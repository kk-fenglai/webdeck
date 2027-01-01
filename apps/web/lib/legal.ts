// Single source of truth for Allpage's public legal pages: reads docs/legal/*.md directly, strips owner-only draft notes
// when rendering, and exposes a release gate that fails whenever any placeholder or draft marker remains.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tableCells } from "@webdeck/deck";
import type { Lang } from "./i18n/core";

export type LegalDocKind = "privacy" | "terms";
export const LEGAL_DOCS: readonly LegalDocKind[] = ["privacy", "terms"];
export const LEGAL_LANGS: readonly Lang[] = ["zh", "en"];

export type InlineNode =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; text: string; href: string };

export type LegalBlock =
  | { type: "heading"; level: 2 | 3; text: string }
  | { type: "paragraph"; inlines: InlineNode[] }
  | { type: "list"; items: InlineNode[][] }
  | { type: "table"; headers: InlineNode[][]; rows: InlineNode[][][] };

export type LegalDocument = {
  title: string;
  effectiveDate: string | null;
  blocks: LegalBlock[];
};

export type LegalGap = {
  file: string;
  line: number;
  section: string;
  kind: "placeholder" | "draft-note" | "unfilled-marker" | "owner-note";
  match: string;
};

const DRAFT_TITLE_SUFFIX = /\s*(?:（草稿）|\(草稿\)|\(draft\))\s*$/i;
const OWNER_BANNER_LINE = /^\*\*草稿，还没有生效。?\*\*|^\*\*This is a draft and is not in force\.?\*\*|^给主人的备注[：:]/i;
const OWNER_QUOTE_NOTE_RE = /^>\s*(给主人的备注[：:].*)$/;
const EFFECTIVE_DATE_LINE = /^(?:生效日期：|Effective date:\s*)/i;
const SAFE_HREF = /^(?:https?:\/\/|mailto:)/i;
const INLINE_TOKEN = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)/g;

const PLACEHOLDER_RE = /\[\[[^\]]+\]\]/g;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const DRAFT_NOTE_RE = /(?:（草稿）|\(草稿\)|\(draft\)|草稿，还没有生效|This is a draft and is not in force)/gi;
const UNFILLED_MARKER_RE = /(?:待补充|待补|待定|待确认|待填写|待确定|\bTo be added\b|\bTo be confirmed\b|\bTo be determined\b|\bTODO\b|\bTBD\b|\bTBC\b)/gi;

function resolveLegalFile(fileName: string, dir?: string): string {
  const candidates = dir
    ? [resolve(dir)]
    : [
        resolve(process.cwd(), "../../docs/legal"),
        resolve(process.cwd(), "docs/legal"),
      ];
  for (const candidate of candidates) {
    const full = join(candidate, fileName);
    if (existsSync(full)) return full;
  }
  throw new Error(`Legal document not found: ${fileName}`);
}

export function legalFileName(kind: LegalDocKind, lang: Lang): string {
  return `${kind}.${lang}.md`;
}

export function readLegalSource(kind: LegalDocKind, lang: Lang, dir?: string): string {
  return readFileSync(resolveLegalFile(legalFileName(kind, lang), dir), "utf8").replace(/\r\n/g, "\n");
}

export function parseInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE_TOKEN)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push({ type: "text", text: text.slice(last, start) });
    if (match[1] !== undefined) {
      nodes.push({ type: "strong", text: match[1] });
    } else if (match[2] !== undefined) {
      nodes.push({ type: "code", text: match[2] });
    } else if (match[3] !== undefined && match[4] !== undefined && SAFE_HREF.test(match[4])) {
      nodes.push({ type: "link", text: match[3], href: match[4] });
    } else {
      nodes.push({ type: "text", text: match[0] });
    }
    last = start + match[0].length;
  }
  if (last < text.length) nodes.push({ type: "text", text: text.slice(last) });
  return nodes;
}

const TABLE_SEPARATOR_RE = /^\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)*\s*\|?$/;

function readRowCells(line: string, spans: [number, number][]): string[] {
  return spans.map(([from, to]) => line.slice(from, to).trim().replace(/\\\|/g, "|"));
}

export function parseLegalMarkdown(raw: string): LegalDocument {
  const cleaned = raw.replace(/\r\n/g, "\n").replace(HTML_COMMENT_RE, "");
  const lines = cleaned.split("\n");
  const cellSpans = tableCells(lines);
  let title = "";
  let effectiveDate: string | null = null;
  const blocks: LegalBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }

    if (line.startsWith("# ") && !title) {
      title = line.slice(2).trim().replace(DRAFT_TITLE_SUFFIX, "").trim();
      i++;
      continue;
    }

    if (line.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      for (const q of quoteLines) {
        if (!q || OWNER_BANNER_LINE.test(q)) continue;
        if (EFFECTIVE_DATE_LINE.test(q)) {
          effectiveDate = q;
        } else {
          blocks.push({ type: "paragraph", inlines: parseInline(q) });
        }
      }
      continue;
    }

    if (line.startsWith("## ")) {
      blocks.push({ type: "heading", level: 2, text: line.slice(3).trim() });
      i++;
      continue;
    }

    if (line.startsWith("### ")) {
      blocks.push({ type: "heading", level: 3, text: line.slice(4).trim() });
      i++;
      continue;
    }

    if (line.startsWith("- ")) {
      const items: InlineNode[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("- ")) {
        items.push(parseInline(lines[i].trim().slice(2).trim()));
        i++;
      }
      blocks.push({ type: "list", items });
      continue;
    }

    const headerSpans = cellSpans[i];
    if (headerSpans && i + 1 < lines.length && TABLE_SEPARATOR_RE.test(lines[i + 1].trim())) {
      const headers = readRowCells(lines[i], headerSpans).map(parseInline);
      i += 2;
      const rows: InlineNode[][][] = [];
      while (i < lines.length && cellSpans[i]) {
        rows.push(readRowCells(lines[i], cellSpans[i]!).map(parseInline));
        i++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith(">") &&
      !lines[i].trim().startsWith("- ") &&
      !(cellSpans[i] && i + 1 < lines.length && TABLE_SEPARATOR_RE.test(lines[i + 1].trim()))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", inlines: parseInline(paraLines.join(" ")) });
    }
  }

  return { title, effectiveDate, blocks };
}

export function loadLegalDocument(kind: LegalDocKind, lang: Lang): LegalDocument {
  return parseLegalMarkdown(readLegalSource(kind, lang));
}

export function findLegalGaps(markdown: string, file: string): LegalGap[] {
  const gaps: LegalGap[] = [];
  const normalized = markdown.replace(/\r\n/g, "\n");
  const rawLines = normalized.split("\n");
  const sectionByLine: string[] = [];
  let currentSection = "顶部";
  for (const rawLine of rawLines) {
    const heading = /^##\s+(.+)$/.exec(rawLine.trim());
    if (heading) currentSection = heading[1].trim();
    sectionByLine.push(currentSection);
  }

  for (const m of normalized.matchAll(HTML_COMMENT_RE)) {
    const start = m.index ?? 0;
    const lineIdx = normalized.slice(0, start).split("\n").length - 1;
    gaps.push({
      file,
      line: lineIdx + 1,
      section: sectionByLine[lineIdx] ?? "顶部",
      kind: "owner-note",
      match: m[0].replace(/\s+/g, " ").trim(),
    });
  }

  const withoutComments = normalized.replace(HTML_COMMENT_RE, (m) => m.replace(/[^\n]/g, " "));
  const lines = withoutComments.split("\n");

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const lineNo = idx + 1;
    const section = sectionByLine[idx] ?? "顶部";

    const ownerQuote = OWNER_QUOTE_NOTE_RE.exec(line.trim());
    if (ownerQuote) {
      gaps.push({ file, line: lineNo, section, kind: "owner-note", match: ownerQuote[0] });
      continue;
    }

    for (const m of line.matchAll(PLACEHOLDER_RE)) {
      gaps.push({ file, line: lineNo, section, kind: "placeholder", match: m[0] });
    }

    const withoutBrackets = line.replace(PLACEHOLDER_RE, " ");
    for (const m of withoutBrackets.matchAll(DRAFT_NOTE_RE)) {
      gaps.push({ file, line: lineNo, section, kind: "draft-note", match: m[0] });
    }
    for (const m of withoutBrackets.matchAll(UNFILLED_MARKER_RE)) {
      gaps.push({ file, line: lineNo, section, kind: "unfilled-marker", match: m[0] });
    }
  }

  return gaps.sort((a, b) => a.line - b.line);
}

export function findAllLegalGaps(dir?: string): LegalGap[] {
  return LEGAL_DOCS.flatMap((kind) =>
    LEGAL_LANGS.flatMap((lang) => {
      const file = `docs/legal/${legalFileName(kind, lang)}`;
      return findLegalGaps(readLegalSource(kind, lang, dir), file);
    }),
  );
}

export function formatLegalGaps(gaps: LegalGap[]): string {
  const lines = gaps.map((g) => `- ${g.file}:${g.line} [${g.section}] (${g.kind}): ${g.match}`);
  return `Found ${gaps.length} unfilled legal placeholder(s) or draft note(s):\n${lines.join("\n")}`;
}
