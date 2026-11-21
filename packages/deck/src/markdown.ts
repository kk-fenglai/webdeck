// Markdown → WebDeck HTML. Browser-safe port of cli/webdeck.mjs (no fs access).
import { marked } from "marked";
import { renderChart } from "./chart";
import { formatValue, isMissing, type DeckData } from "./data";
import { RUNTIME_CSS, RUNTIME_JS } from "./runtime.generated";
import { fontLinks, getTheme, splitThemeCss } from "./themes";

export type DeckMeta = {
  title?: string;
  theme?: string;
  lang?: string;
  description?: string;
  [k: string]: string | undefined;
};

export type BuildOptions = {
  /** override frontmatter values */
  meta?: Partial<DeckMeta>;
  /** brand colours, applied only to themes whose index entry has brand: true */
  brand?: { primary?: string; secondary?: string };
  /** extra HTML appended inside <head> (og tags, etc.) */
  head?: string;
  /** extra HTML appended at the end of <body> (tracker, etc.) */
  bodyEnd?: string;
  /** structured values and charts referenced by {{v:key}} / {{chart:key}} */
  data?: DeckData;
  /** source file id → name, shown under charts (see renderChart) */
  fileNames?: Record<string, string>;
  /** JSON written to <script type="application/json" id="webdeck-data"> */
  embedData?: Record<string, unknown>;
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

export function splitSlides(body: string): string[] {
  const slides: string[] = [];
  let cur: string[] = [];
  let fence = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && /^---\s*$/.test(line)) { slides.push(cur.join("\n")); cur = []; continue; }
    cur.push(line);
  }
  slides.push(cur.join("\n"));
  return slides.filter((s) => s.trim().length);
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
export const decodeEntities = (s: string) => s.replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e: string) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] ?? m));

export const esc = (s: unknown) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

const missing = (key: string) => `<span class="wd-todo">缺少数据：${esc(key)}</span>`;

/** Replaces {{chart:key}} paragraphs and {{v:key}} references, leaving <code>/<pre> content untouched. */
function applyDataRefs(html: string, data?: DeckData, fileNames?: Record<string, string>): string {
  html = html.replace(/<p>\s*\{\{chart[:：]\s*([\w.-]+)\s*\}\}\s*<\/p>/g, (_, key: string) => {
    const chart = data?.charts[key];
    return chart ? renderChart(chart, data!.values, fileNames) : `<p>${missing(key)}</p>`;
  });
  return html
    .split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/g)
    .map((part, idx) => {
      if (idx % 2) return part;
      return part
        .replace(/\{\{v[:：]\s*([\w.-]+)\s*\}\}/g, (_, key: string) => {
          const v = data?.values[key];
          return v && !isMissing(v) ? `<span class="wd-v" data-key="${esc(key)}">${esc(formatValue(v))}</span>` : missing(key);
        })
        .replace(/\{\{chart[:：]\s*([\w.-]+)\s*\}\}/g, (_, key: string) => {
          const chart = data?.charts[key];
          return chart ? renderChart(chart, data!.values, fileNames) : missing(key);
        });
    })
    .join("");
}

function renderSlide(md: string, i: number, data?: DeckData, fileNames?: Record<string, string>): { html: string; title: string } {
  const classes = ["slide"];
  md = md.replace(/<!--\s*\.class:\s*([\w\s-]+?)\s*-->/g, (_, c: string) => { classes.push(...c.split(/\s+/)); return ""; });
  let useSteps = false;
  md = md.replace(/<!--\s*steps\s*-->/g, () => { useSteps = true; return ""; });

  let notes = "";
  const n = md.split(/^\?\?\?\s*$/m);
  if (n.length > 1) { md = n[0]; notes = n.slice(1).join("\n"); }

  // inline conventions for proposals: [[待补充: xxx]] → highlighted placeholder; {{src: file p.3}} → source chip
  md = md
    .replace(/\[\[(待补充|TODO|To confirm)[:：]?\s*([^\]]*)\]\]/g, (_, k: string, t: string) => `<span class="wd-todo" title="Not found in the approved knowledge base · 未在知识库中找到">${esc(k)}${t ? (k === "待补充" ? "：" : ": ") + esc(t) : ""}</span>`)
    .replace(/\{\{src[:：]\s*([^}]+)\}\}/g, (_, t: string) => `<span class="wd-src" title="${esc(t)}">${esc(t.length > 14 ? t.slice(0, 12) + "…" : t)}</span>`);

  let html = applyDataRefs(marked.parse(md.trim(), { async: false }) as string, data, fileNames);
  if (useSteps) html = html.replace(/<li>/g, '<li class="wd-step">');
  if (classes.includes("split")) {
    const parts = html.split(/(?=<h3[\s>])/);
    const head = parts[0].startsWith("<h3") ? "" : (parts.shift() as string);
    if (parts.length) html = head + parts.map((p) => `<div class="col">\n${p}</div>`).join("\n");
  }
  const notesHtml = notes.trim() ? `\n  <aside class="notes">${applyDataRefs(marked.parse(notes.trim(), { async: false }) as string, data, fileNames)}</aside>` : "";
  const title = decodeEntities((html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/)?.[1] ?? `第 ${i + 1} 页`).replace(/<[^>]+>/g, "")).trim();
  return { html: `<section class="${classes.join(" ")}" data-index="${i + 1}">\n${html}${notesHtml}\n</section>`, title };
}

export function buildDeck(src: string, opts: BuildOptions = {}): BuildResult {
  const parsed = parseFrontmatter(src);
  const meta: DeckMeta = { ...parsed.meta, ...Object.fromEntries(Object.entries(opts.meta ?? {}).filter(([, v]) => v != null && v !== "")) };
  const rendered = splitSlides(parsed.body).map((s, i) => renderSlide(s, i, opts.data, opts.fileNames));
  const html = renderDocument(meta, rendered.map((r) => r.html), opts);
  return { html, slides: rendered.length, meta, slideTitles: rendered.map((r) => r.title) };
}

function renderDocument(meta: DeckMeta, slides: string[], opts: BuildOptions): string {
  const title = meta.title || "WebDeck";
  const { meta: theme, css: themeCss } = getTheme(meta.theme);
  const [cssBefore, cssAfter] = splitThemeCss(themeCss);
  const brandStyle =
    theme.brand && (opts.brand?.primary || opts.brand?.secondary)
      ? ` style="${opts.brand?.primary ? `--wd-brand:${esc(opts.brand.primary)};` : ""}${opts.brand?.secondary ? `--wd-brand-2:${esc(opts.brand.secondary)};` : ""}"`
      : "";
  const rtl = /^(ar|he|fa|ur)(-|$)/i.test(meta.lang || "");
  return `<!DOCTYPE html>
<html lang="${esc(meta.lang || "zh-CN")}"${rtl ? ' dir="rtl"' : ""} data-theme="${theme.slug}"${brandStyle}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="webdeck">
<title>${esc(title)}</title>
${meta.description ? `<meta name="description" content="${esc(meta.description)}">\n` : ""}${theme.fonts ? fontLinks(theme.fonts) + "\n" : ""}${opts.head ?? ""}${opts.embedData ? `<script type="application/json" id="webdeck-data">${JSON.stringify(opts.embedData).replace(/</g, "\\u003c")}</script>\n` : ""}<style>
${cssBefore}${RUNTIME_CSS}
${cssAfter}</style>
</head>
<body>
<main class="wd-deck">
${slides.join("\n\n")}
</main>
<script>
${RUNTIME_JS}
</script>
${opts.bodyEnd ?? ""}</body>
</html>
`;
}
