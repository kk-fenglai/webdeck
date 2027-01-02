// Markdown → Allpage HTML. Browser-safe port of cli/webdeck.mjs (no fs access).
import { Marked, Tokenizer, type Token, type Tokens } from "marked";
import { renderChart } from "./chart";
import { dropRepeatedUnit, formatValue, isMissing, type DeckData } from "./data";
import { esc, isElement, stripComments } from "./html";
import { missingMarks } from "./missing";
import { studioData, type ReaderData, type ShownData } from "./shown";
import { RUNTIME_CSS, RUNTIME_JS } from "./runtime.generated";
import { DEFAULT_LANG, wordsFor, type Words } from "./words";
import { coverTone, fontLinks, getTheme, linkColour, needsDarkText, splitThemeCss, type ThemeSlug } from "./themes";

export type DeckMeta = {
  title?: string;
  theme?: string;
  lang?: string;
  description?: string;
  [k: string]: string | undefined;
};

/** Who the page is for. When it was published is a separate matter: an export is for readers and was never published. */
export type Audience =
  | {
      /** Anyone outside the studio. The page carries no comments of its Markdown and no keys. */
      for: "readers";
      data?: ReaderData;
      /** written to <script type="application/json" id="webdeck-data"> */
      publishedAt?: Date;
    }
  | {
      /** The people working on the page. */
      for: "studio";
      data?: DeckData;
      /** source file id → name; given, each chart names where its numbers come from, and a file missing from the map shows as deleted */
      fileNames?: Record<string, string>;
      /**
       * Every block of text that can be edited in place carries `data-wd-at="start:end"`, the range of its inline Markdown
       * in `src`, and every inline mark (placeholder, source chip, value) carries its source in `data-wd-raw`.
       */
      editable?: boolean;
    };

export type BuildOptions = Audience & {
  /** override frontmatter values */
  meta?: Partial<DeckMeta>;
  /** brand colours, applied only to themes whose index entry has brand: true */
  brand?: { primary?: string; secondary?: string };
  /** extra HTML appended inside <head> (og tags, etc.) */
  head?: string;
  /** extra HTML appended at the end of <body> (tracker, etc.) */
  bodyEnd?: string;
  /** the CSS of a theme: on the server `themeCss` from `@webdeck/deck/theme-css`, in the browser the CSS it has fetched */
  themeCss: (slug: ThemeSlug) => string;
};

export type BuildResult = { html: string; slides: number; meta: DeckMeta; slideTitles: string[] };

export function parseFrontmatter(src: string): { meta: DeckMeta; body: string } {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) return { meta: {}, body: src };
  const meta: DeckMeta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (kv) (meta as Record<string, string>)[kv[1]] = kv[2].replace(/^["']|["']$/g, "");
  }
  return { meta, body: src.slice(m[0].length) };
}

const BREAK = /^---\s*$/;
/** The line that starts the speaker notes of a slide. */
export const NOTES = /^\?\?\?\s*$/;
const LIST_MARKERS = /^(\s*)((?:(?:[-*+]|\d{1,9}[.)])\s+)*)/;
/** What ends a list item when it stands further left than the item's text. */
const STARTS_ANEW = /^\s*(?:#|```|~~~|(?:[-*+]|\d{1,9}[.)])(?:\s|$))/;
/** A line of three or more backticks or tildes: where it stands, whether a list item starts on it, the marks and what follows them. */
const FENCE = /^(\s*)((?:(?:[-*+]|\d{1,9}[.)])\s+)*)(`{3,}|~{3,})([^\n]*)$/;
type Fence = { at: number; indent: number; starts: boolean; mark: string; info: string };
/** Lines `from` to `to` are a code block, the lines that open and close it included. `open` is set when nothing closes it. */
type CodeBlock = { from: number; to: number; open?: Fence };

const width = (blank: string) => blank.replace(/\t/g, "    ").length;

function fenceAt(line: string, at: number): Fence[] {
  const m = FENCE.exec(line);
  // ```x``` on one line is code within a sentence
  if (!m || (m[3][0] === "`" && m[4].includes("`"))) return [];
  return [{ at, indent: width(m[1] + m[2]), starts: m[2] !== "", mark: m[3], info: m[4].trim() }];
}

/**
 * Finds the lines that separate two slides, each a "---" outside a code block, and the code blocks, the way the renderer
 * finds them. What is not closed ends with its slide, so one slide never takes in the next. So does a block after which a
 * later slide opens another (a fence that names a language): its own end is missing, and the later one's is not it.
 */
function scan(lines: string[]): { breaks: number[]; code: CodeBlock[] } {
  const fences = lines.flatMap(fenceAt);
  const nextBreak = new Array<number>(lines.length + 1).fill(lines.length);
  for (let i = lines.length - 1; i >= 0; i--) nextBreak[i] = BREAK.test(lines[i]) ? i : nextBreak[i + 1];
  const breaks: number[] = [];
  const code: CodeBlock[] = [];
  /** Where the text of each list item around the line starts. */
  const items: number[] = [];
  /** Whether the item has had a blank line, and whether the line before was a heading or a fence. Without either, a line further left still belongs to it. */
  let blank = false;
  let apart = false;
  const leaves = (line: string, item: number) => width(/^\s*/.exec(line)![0]) < item && (blank || apart || STARTS_ANEW.test(line));
  const passed = (line: string, item: number) => {
    if (!line.trim()) { blank = true; return; }
    const [start, lead, markers] = LIST_MARKERS.exec(line)!;
    const indent = markers ? 0 : width(lead) - item;
    apart = indent > 3 || (/^(?:#|```|~~~)/.test(line.slice(start.length)) && indent < item);
  };
  let f = 0;
  for (let i = 0; i < lines.length; i++) {
    if (nextBreak[i] === i) { breaks.push(i); items.length = 0; continue; }
    if (!lines[i].trim()) { blank = true; continue; }
    if (NOTES.test(lines[i])) { items.length = 0; continue; }
    while (f < fences.length && fences[f].at < i) f++;
    const fence = fences[f]?.at === i ? fences[f] : undefined;
    const [, lead, markers] = LIST_MARKERS.exec(lines[i])!;
    while (items.length && leaves(lines[i], items.at(-1)!)) items.pop();
    if (markers) { items.push(width(lead + markers)); blank = false; }
    const item = items.at(-1) ?? 0;
    passed(lines[i], item);
    // four spaces or more make it text that is indented as code, not a fence
    if (!fence || fence.indent - item > 3) continue;
    const closes = (x: Fence | undefined) => !!x && !x.starts && !x.info && x.mark[0] === fence.mark[0] && x.mark.length >= fence.mark.length && x.indent - item <= 3;

    if (item) {
      // ends with the item at the latest, and a "---" at the start of a line ends the item
      let to = i;
      for (let n = f + 1; to + 1 < lines.length; to++) {
        const next = lines[to + 1];
        if (BREAK.test(next) || NOTES.test(next) || (next.trim() && leaves(next, item))) break;
        passed(next, item);
        while (n < fences.length && fences[n].at < to + 1) n++;
        if (fences[n]?.at === to + 1 && closes(fences[n])) { to++; break; }
      }
      code.push({ from: i, to });
      i = to;
      continue;
    }
    let end: number | undefined;
    for (let n = f + 1; n < fences.length && end === undefined; n++) {
      const next = fences[n];
      if (closes(next)) end = next.at;
      else if (!next.starts && next.info && next.indent <= 3 && next.mark[0] === fence.mark[0] && next.mark.length >= fence.mark.length && nextBreak[i] < next.at) break;
    }
    const to = end ?? nextBreak[i] - 1;
    code.push({ from: i, to, ...(end === undefined ? { open: fence } : {}) });
    i = to;
  }
  return { breaks, code };
}

export function splitSlides(body: string): string[] {
  const lines = body.split(/\r?\n/);
  const { breaks } = scan(lines);
  return [...breaks, lines.length].map((end, i) => lines.slice(i ? breaks[i - 1] + 1 : 0, end).join("\n")).filter((s) => s.trim().length);
}

/** Where each slide of `body` starts and ends, for the slides splitSlides returns. */
export function slideSpans(body: string): { start: number; end: number }[] {
  const lines = body.split("\n");
  const separators = new Set(scan(lines).breaks);
  const spans: { start: number; end: number }[] = [];
  let start = 0;
  let at = 0;
  lines.forEach((line, i) => {
    if (separators.has(i)) { spans.push({ start, end: Math.max(start, at - 1) }); start = at + line.length + 1; }
    at += line.length + 1;
  });
  spans.push({ start, end: body.length });
  return spans.filter((s) => body.slice(s.start, s.end).trim().length);
}

/** For each line, whether it is part of a code block. */
export function codeLines(lines: string[]): boolean[] {
  const inside = lines.map(() => false);
  for (const { from, to } of scan(lines).code) inside.fill(true, from, to + 1);
  return inside;
}

/**
 * One slide's Markdown with a code block it leaves open closed, so that it can stand before another slide. Marks that
 * open a block with nothing in it at the very end are left out: there they are a closing line written a second time.
 */
export function closeCode(slide: string): string {
  if (!scan(slide.split("\n")).code.at(-1)?.open) return slide;
  // the renderer takes speaker notes apart first, so each half needs its own end
  const halves = slide.split(/^(\?\?\?[^\S\n]*)$/m);
  return halves.map((text, i) => {
    const lines = text.split("\n");
    const last = i % 2 ? undefined : scan(lines).code.at(-1);
    if (!last?.open) return text;
    const body = text.trimEnd();
    const before = lines.slice(0, last.from).join("\n").trimEnd();
    const empty = !last.open.info && !lines.slice(last.from + 1).join("").trim();
    return (empty && before ? before : `${body}\n${" ".repeat(last.open.indent)}${last.open.mark}`) + text.slice(body.length);
  }).join("");
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
export const decodeEntities = (s: string) => s.replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e: string) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] ?? m));

/** What every slide of one page is rendered with. */
type Page = { w: Words; data?: ShownData; readers: boolean; dashedLines?: boolean };

/** A {{v:key}} with the inline marks that close right after it and the text up to the next tag or reference. */
const VALUE_THEN_TEXT = /(\{\{v[:：]\s*([\w.-]+)\s*\}\})((?:<\/(?:strong|em|del|a)>)*)([^<{]*)/g;

/** Empty `{{}}` braces left behind by a model slip. */
const EMPTY_BRACES = /\{\{\s*\}\}/g;

/** Replaces {{chart:key}} paragraphs and {{v:key}} references, leaving <code>/<pre> content untouched. */
function applyDataRefs(html: string, { w, data, readers, dashedLines }: Page, editable = false): string {
  const missing = (key: string, attrs = "") => missingMarks([key], data?.values, w, readers, attrs);
  const raw = (match: string) => (editable ? ` data-wd-raw="${esc(decodeEntities(match))}"` : "");
  html = html.replace(/<p>\s*\{\{chart[:：]\s*([\w.-]+)\s*\}\}\s*<\/p>/g, (_, key: string) => {
    const chart = data?.charts[key];
    return chart ? renderChart(chart, data!.values, w, readers ? undefined : key, dashedLines) : `<p>${missing(key)}</p>`;
  });
  return html
    .split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/g)
    .map((part, idx) => {
      if (idx % 2) return part;
      return part
        .replace(VALUE_THEN_TEXT, (_, m: string, key: string, close: string, after: string) => {
          const v = data?.values[key];
          return v && !isMissing(v)
            ? `<span class="wd-v"${readers ? "" : ` data-key="${esc(key)}"`}${raw(m)}>${esc(formatValue(v))}</span>${close}${dropRepeatedUnit(v, after)}`
            : missing(key, raw(m)) + close + after;
        })
        .replace(/\{\{chart[:：]\s*([\w.-]+)\s*\}\}/g, (_, key: string) => {
          const chart = data?.charts[key];
          return chart ? renderChart(chart, data!.values, w, readers ? undefined : key, dashedLines) : missing(key);
        })
        .replace(EMPTY_BRACES, "");
    })
    .join("");
}

/** A fact still to be filled in: [[待补充：…]], [[TODO: …]], [[To confirm: …]]. */
export const TODO_MARK = /\[\[(待补充|TODO|To confirm)[:：]?\s*([^\]]*)\]\]/g;
const SRC_MARK = /\{\{src[:：]\s*([^}]+)\}\}/g;

/** Inline conventions for proposals: [[待补充: xxx]] → highlighted placeholder; {{src: file p.3}} → source chip. */
function inlineMarks(md: string, w: Words, editable: boolean): string {
  const raw = (match: string) => (editable ? ` data-wd-raw="${esc(match)}"` : "");
  return md
    .replace(TODO_MARK, (m: string, k: string, t: string) => {
      const clean = t.replace(EMPTY_BRACES, "").trim();
      return `<span class="wd-todo"${raw(m)} title="${w.todoTitle}">${k === "待补充" ? w.todo + (clean && w.colon) : esc(k) + (clean && ": ")}${esc(clean)}</span>`;
    })
    .replace(SRC_MARK, (m: string, t: string) => `<span class="wd-src"${raw(m)} title="${esc(t)}">${esc(t.length > 14 ? t.slice(0, 12) + "…" : t)}</span>`);
}

type Located = { at?: string };
const located = (token: object) => (token as Located).at;
// What may stand between two blocks of text in the source: indentation and the markers of lists, quotes, headings and tables.
const MARKERS = /^[\s>#*+\-|:\d.)[\]xX]*$/;
const CHART_ONLY = /^\{\{chart[:：]\s*[\w.-]+\s*\}\}$/;

/**
 * Marks each block of text in `tokens` with the range its inline Markdown occupies in `md`, shifted by `base`.
 * A block is marked only when that range holds exactly the block's text, so anything unusual (wrapped lines inside a
 * list or a quote, escaped pipes) stays unmarked rather than pointing at the wrong place.
 */
function locate(tokens: Token[], md: string, base: number): void {
  let cursor = 0;
  const mark = (token: Token, start: number, end: number) => { (token as Located).at = `${base + start}:${base + end}`; };
  const text = (token: Token, value: string, limit: number) => {
    const start = value ? md.indexOf(value, cursor) : -1;
    if (start < 0 || start + value.length > limit || !MARKERS.test(md.slice(cursor, start)) || CHART_ONLY.test(value.trim())) return;
    mark(token, start, start + value.length);
    cursor = start + value.length;
  };
  const table = (token: Tokens.Table, start: number) => {
    const lines = token.raw.split("\n");
    let lineStart = start;
    lines.forEach((line, row) => {
      const cells = row === 0 ? token.header : row === 1 ? [] : token.rows[row - 2] ?? [];
      const spans = cellSpans(line);
      if (spans.length === cells.length) {
        cells.forEach((cell, i) => {
          const [from, to] = spans[i];
          if (line.slice(from, to).replace(/\\\|/g, "|") === cell.text) mark(cell as unknown as Token, lineStart + from, lineStart + to);
        });
      }
      lineStart += line.length + 1;
    });
  };
  const visit = (token: Token, limit: number, start: number | null) => {
    if (token.type === "heading" || token.type === "paragraph") text(token, (token as Tokens.Heading).text, limit);
    else if (token.type === "text" && (token as Tokens.Text).tokens) text(token, (token as Tokens.Text).text, limit);
    else if (token.type === "list") {
      let itemStart = start;
      for (const item of (token as Tokens.List).items) {
        // a top-level item starts over at its own first character, so one unmarked item does not cost the ones after it
        if (itemStart !== null && md.startsWith(item.raw, itemStart)) { cursor = itemStart; itemStart += item.raw.length; } else itemStart = null;
        for (const child of item.tokens) visit(child, limit, null);
      }
    }
    else if (token.type === "blockquote") for (const child of (token as Tokens.Blockquote).tokens) visit(child, limit, null);
    else if (token.type === "table" && start !== null) table(token as Tokens.Table, start);
  };
  let offset = 0;
  for (const token of tokens) {
    cursor = offset;
    visit(token, offset + token.raw.length, offset);
    offset += token.raw.length;
  }
}

/** The [start, end) of each cell's trimmed text in one table row, split the way GFM splits it. */
function cellSpans(line: string): [number, number][] {
  const pipes: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === "|") pipes.push(i);
  }
  const bounds = [-1, ...pipes, line.length];
  const spans: [number, number][] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    let from = bounds[i] + 1;
    let to = bounds[i + 1];
    const edge = i === 0 || i + 2 === bounds.length;
    if (edge && !line.slice(from, to).trim()) continue;
    if (from < to && line[from] === " ") from++;
    while (from < to && /\s/.test(line[from])) from++;
    while (to > from && /\s/.test(line[to - 1])) to--;
    if (from === to && !line.slice(bounds[i] + 1, bounds[i + 1]).trim()) from = to = Math.min(bounds[i] + 2, bounds[i + 1]);
    spans.push([from, to]);
  }
  return spans;
}

/** The rows of each table in `tokens`, by the line they stand on; the row under the header, which sets the columns, is "". */
function tableRows(tokens: Token[], line: number, rows: Map<number, string>): void {
  for (const token of tokens) {
    if (token.type === "table") token.raw.trimEnd().split("\n").forEach((row, i) => rows.set(line + i, i === 1 ? "" : row.trim()));
    else if (token.type === "blockquote") tableRows((token as Tokens.Blockquote).tokens, line, rows);
    else if (token.type === "list") {
      let at = line;
      for (const item of (token as Tokens.List).items) { tableRows(item.tokens, at, rows); at += item.raw.split("\n").length - 1; }
    }
    line += token.raw.split("\n").length - 1;
  }
}

/**
 * For each line of a deck, the [start, end) of each cell's text when the page shows the line as a row of a table, and null
 * when it does not. The row that sets the columns has no cells. Write a text into a cell with `cellText`.
 */
export function tableCells(lines: string[]): ([number, number][] | null)[] {
  const rows = new Map<number, string>();
  const ends = [...scan(lines).breaks, ...lines.flatMap((line, i) => (NOTES.test(line) ? [i] : [])), lines.length].sort((a, b) => a - b);
  let start = 0;
  for (const end of ends) {
    tableRows(markdown.lexer(lines.slice(start, end).join("\n")), start, rows);
    start = end + 1;
  }
  return lines.map((line, i) => {
    const row = rows.get(i);
    // in a list or a quote the row starts behind the marks of those
    const at = row === undefined ? -1 : line.lastIndexOf(row);
    if (row === undefined || at < 0) return null;
    return cellSpans(row).map(([from, to]) => [at + from, at + to]);
  });
}

/** `text` as it is written in a cell of a table: on one line, with each | escaped that is not escaped yet. */
export const cellText = (text: string) => text.trim().replace(/\s*[\r\n]\s*/g, " ").replace(/\\[^]|\\$|\|/g, (m) => (m.length > 1 ? m : `\\${m}`));

/** A tag at the start of a text, or of a line that would start a block of HTML. */
const TAG_NAME = /^ {0,3}<\/?([a-z][\w-]*)/i;
/** "<A1>" is a model, not HTML. */
const namesNoElement = (src: string) => { const name = TAG_NAME.exec(src)?.[1]; return name !== undefined && !isElement(name); };
/** Units that are no English letters: in Chinese, and the signs for inches and feet, straight or as an input method turns them. */
const UNIT = "(?:毫米|厘米|公分|米|[\"″“”'′‘’])";
/** A number the page takes from its data, which reads as digits. */
const VALUE = String.raw`\{\{v[:：]\s*[\w.-]+\s*\}\}`;
/** A * that is a sign between two sides of a size: "10*20", "10mm*20mm", "L*W", "10 米*20 米", also where a side comes from the data. */
const TIMES = new RegExp(`(?<=[A-Za-z0-9]|${VALUE})\\*(?=[A-Za-z0-9]|${VALUE})|(?<=(?:\\d|${VALUE})\\s*${UNIT})\\*(?=\\d|${VALUE})`, "g");

/** Per lexer, each text it has read with the signs of sizes masked. The library asks at every character, and a long text takes a while to mask. */
const maskedTexts = new WeakMap<object, Map<string, string>>();
function maskTimes(lexer: object, text: string): string {
  let texts = maskedTexts.get(lexer);
  if (!texts) maskedTexts.set(lexer, (texts = new Map()));
  let masked = texts.get(text);
  if (masked === undefined) texts.set(text, (masked = text.replace(TIMES, "x")));
  return masked;
}

/**
 * The one way Markdown is read here: the reader's page, the speaker notes and the studio's editable page. It is GFM, except
 * where that would take characters out of a number, a size or a model name. The renderers add to blocks that `locate`
 * marked where they stand in the source; other blocks come out as always.
 */
const markdown = new Marked({
  tokenizer: {
    // "3~5 days, 8~10 people": only a doubled ~ strikes out
    del(src) { return src.startsWith("~~") ? false : undefined; },
    // a sign between two sides of a size neither opens nor closes emphasis
    emStrong(src, maskedSrc, prevChar) {
      if (src[0] !== "*" && src[0] !== "_") return undefined;
      const masked = maskTimes(this.lexer, maskedSrc);
      const at = masked.length - src.length;
      return masked[at] === maskedSrc[at] ? Tokenizer.prototype.emStrong.call(this, src, masked, prevChar) : undefined;
    },
    html(src) { return namesNoElement(src) ? undefined : false; },
    // the whole tag at once: read on from its "<", a tag inside one of its attributes would become HTML
    tag(src) {
      const raw = namesNoElement(src) && this.rules.inline.tag.exec(src)?.[0];
      return raw ? ({ type: "text", raw, text: esc(raw) } as unknown as Tokens.Tag) : false;
    },
  },
  renderer: {
    heading(token) {
      const at = located(token);
      return at ? `<h${token.depth} data-wd-at="${at}">${this.parser.parseInline(token.tokens)}</h${token.depth}>\n` : false;
    },
    paragraph(token) {
      const at = located(token);
      return at ? `<p data-wd-at="${at}">${this.parser.parseInline(token.tokens)}</p>\n` : false;
    },
    tablecell(token) {
      const at = located(token);
      if (!at) return false;
      const tag = token.header ? "th" : "td";
      return `<${tag}${token.align ? ` align="${token.align}"` : ""} data-wd-at="${at}">${this.parser.parseInline(token.tokens)}</${tag}>\n`;
    },
    // the text of a tight list item; a span, because the item may also hold a nested list
    text(token) {
      const at = located(token);
      return at && "tokens" in token && token.tokens ? `<span data-wd-at="${at}">${this.parser.parseInline(token.tokens)}</span>` : false;
    },
  },
});

/** Renders one slide's Markdown with its editable blocks located; `base` is where `md` starts in the deck source. */
function editableHtml(md: string, w: Words, base: number): string {
  const tokens = markdown.lexer(md);
  // the lexer normalises some input (CRLF, tabs); positions would be off, so such a slide is simply not editable
  if (tokens.map((t) => t.raw).join("") === md) locate(tokens, md, base);
  return markdown
    .parser(tokens)
    .split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/g)
    .map((part, idx) => (idx % 2 ? part : part.replace(new RegExp(`${TODO_MARK.source}|${SRC_MARK.source}`, "g"), (m) => inlineMarks(decodeEntities(m), w, true))))
    .join("");
}

/** Code, which matches first and is left as it is, or a layout instruction: `<!-- .class: cover -->`, `<!-- steps -->`. */
const DIRECTIVE = new RegExp([
  "^[ \\t]*(`{3,}(?![^\\n]*`)|~{3,})[^\\n]*(?:\\n(?![ \\t]*\\1[`~]*[ \\t]*$)[^\\n]*)*(?:\\n[^\\n]*)?",
  "(?<!`)(`+)(?!`)[^\\n]*?(?<!`)\\2(?!`)",
  "<!--\\s*\\.class:\\s*([\\w\\s-]+?)\\s*-->",
  "<!--\\s*(steps)\\s*-->",
].join("|"), "gm");

/** `at` is where `md` starts in the deck source; given, the slide is rendered editable. */
function renderSlide(md: string, i: number, page: Page, at?: number): { html: string; title: string } {
  const { w } = page;
  const source = md;
  const classes = ["slide"];
  let useSteps = false;
  md = md.replace(DIRECTIVE, (match: string, _fence, _tick, names?: string, steps?: string) => {
    if (names) classes.push(...names.split(/\s+/));
    else if (steps) useSteps = true;
    else return match;
    return "";
  });

  let notes = "";
  const n = md.split(/^\?\?\?\s*$/m);
  if (n.length > 1) { md = n[0]; notes = n.slice(1).join("\n"); }

  md = inlineMarks(md, w, false);

  let html = applyDataRefs(at === undefined ? (markdown.parse(md.trim(), { async: false }) as string) : editableHtml(source.split(/^\?\?\?\s*$/m)[0], w, at), page, at !== undefined);
  if (useSteps) html = html.replace(/<li>/g, '<li class="wd-step">');
  if (classes.includes("split")) {
    const parts = html.split(/(?=<h3[\s>])/);
    const head = parts[0].startsWith("<h3") ? "" : (parts.shift() as string);
    if (parts.length) html = head + parts.map((p) => `<div class="col">\n${p}</div>`).join("\n");
  }
  const notesHtml = notes.trim() ? `\n  <aside class="notes">${applyDataRefs(markdown.parse(notes.trim(), { async: false }) as string, page)}</aside>` : "";
  const title = decodeEntities((html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/)?.[1] ?? w.slide(i + 1)).replace(/<[^>]+>/g, "")).trim();
  return { html: `<section class="${classes.join(" ")}" data-index="${i + 1}">\n${html}${notesHtml}\n</section>`, title };
}

export function buildDeck(src: string, opts: BuildOptions): BuildResult {
  const parsed = parseFrontmatter(src);
  const meta: DeckMeta = { ...parsed.meta, ...Object.fromEntries(Object.entries(opts.meta ?? {}).filter(([, v]) => v != null && v !== "")) };
  const slides = splitSlides(parsed.body);
  const bodyStart = src.length - parsed.body.length;
  const spans = opts.for === "studio" && opts.editable ? slideSpans(parsed.body) : [];
  const w = wordsFor(meta.lang || undefined);
  const { dashedLines } = getTheme(meta.theme);
  const page: Page = opts.for === "readers" ? { w, data: opts.data, readers: true, dashedLines } : { w, data: opts.data && studioData(opts.data, w, opts.fileNames), readers: false, dashedLines };
  const rendered = slides.map((s, i) => {
    const span = spans.length === slides.length && parsed.body.slice(spans[i].start, spans[i].end) === s ? spans[i] : undefined;
    return renderSlide(s, i, page, span && bodyStart + span.start);
  });
  const html = renderDocument(meta, rendered.map((r) => r.html), opts);
  return { html, slides: rendered.length, meta, slideTitles: rendered.map((r) => r.title) };
}

/** The attributes of <html> that say which language a page is in and which way it reads. */
export const langAttrs = (lang: string) => `lang="${esc(lang)}"${/^(ar|he|fa|ur)(-|$)/i.test(lang) ? ' dir="rtl"' : ""}`;

function renderDocument(meta: DeckMeta, slides: string[], opts: BuildOptions): string {
  const title = meta.title || "Allpage";
  const publishedAt = opts.for === "readers" ? opts.publishedAt : undefined;
  const theme = getTheme(meta.theme);
  const [cssBefore, cssAfter] = splitThemeCss(opts.themeCss(theme.slug));
  const link = opts.brand?.primary && linkColour(opts.brand.primary, theme.colors.bg);
  const brandStyle =
    theme.brand && (opts.brand?.primary || opts.brand?.secondary)
      ? ` style="${opts.brand?.primary ? `--wd-brand:${esc(opts.brand.primary)};` : ""}${link !== opts.brand?.primary ? `--wd-brand-link:${link};` : ""}${opts.brand?.secondary ? `--wd-brand-2:${esc(opts.brand.secondary)};` : ""}"`
      : "";
  const cover = theme.brand && opts.brand?.primary ? ` data-cover="${coverTone(opts.brand.primary)}${needsDarkText(opts.brand.primary) ? " dark-text" : ""}"` : "";
  return `<!DOCTYPE html>
<html ${langAttrs(meta.lang || DEFAULT_LANG)} data-theme="${theme.slug}"${cover}${brandStyle}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="webdeck">
<title>${esc(title)}</title>
${meta.description ? `<meta name="description" content="${esc(meta.description)}">\n` : ""}${theme.fonts ? fontLinks(theme.fonts) + "\n" : ""}${opts.head ?? ""}${publishedAt ? `<script type="application/json" id="webdeck-data">${JSON.stringify({ publishedAt })}</script>\n` : ""}<style>
${cssBefore}${RUNTIME_CSS}
${cssAfter}</style>
</head>
<body>
<main class="wd-deck">
${opts.for === "readers" ? stripComments(slides.join("\n\n")) : slides.join("\n\n")}
</main>
<script>
${RUNTIME_JS}
</script>
${opts.bodyEnd ?? ""}</body>
</html>
`;
}
