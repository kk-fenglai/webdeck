#!/usr/bin/env node
// WebDeck CLI — Markdown → single-file HTML deck
import { existsSync, readFileSync, writeFileSync, watch } from "node:fs";
import { dirname, resolve, basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";

const here = dirname(fileURLToPath(import.meta.url));
const runtimeDir = resolve(here, "../runtime");
const themesDir = resolve(here, "../themes");

const USAGE = `webdeck — HTML-native presentations

Usage:
  webdeck build <deck.md> [-o out.html] [--watch]

Markdown conventions:
  ---                    slide separator (a leading --- block is frontmatter)
  <!-- .class: cover --> add classes to the current slide
  <!-- steps -->         reveal this slide's list items one by one
  ???                    everything after is speaker notes
`;

function parseFrontmatter(src) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) return { meta: {}, body: src };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (kv) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, "");
  }
  return { meta, body: src.slice(m[0].length) };
}

function splitSlides(body) {
  // split on lines that are exactly "---", ignoring fenced code blocks
  const slides = [];
  let cur = [], fence = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && /^---\s*$/.test(line)) { slides.push(cur.join("\n")); cur = []; continue; }
    cur.push(line);
  }
  slides.push(cur.join("\n"));
  return slides.filter((s) => s.trim().length);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function renderSlide(md, i) {
  const classes = ["slide"];
  md = md.replace(/<!--\s*\.class:\s*([\w\s-]+?)\s*-->/g, (_, c) => { classes.push(...c.split(/\s+/)); return ""; });
  let useSteps = false;
  md = md.replace(/<!--\s*steps\s*-->/g, () => { useSteps = true; return ""; });

  let notes = "";
  const n = md.split(/^\?\?\?\s*$/m);
  if (n.length > 1) { md = n[0]; notes = n.slice(1).join("\n"); }

  let html = marked.parse(md.trim());
  if (useSteps) html = html.replace(/<li>/g, '<li class="wd-step">');
  if (classes.includes("split")) {
    // each <h3> starts a new column; anything before the first <h3> (e.g. the <h2>) stays on top
    const parts = html.split(/(?=<h3[\s>])/);
    const head = parts[0].startsWith("<h3") ? "" : parts.shift();
    if (parts.length) html = head + parts.map((p) => `<div class="col">\n${p}</div>`).join("\n");
  }
  const notesHtml = notes.trim() ? `\n  <aside class="notes">${marked.parse(notes.trim())}</aside>` : "";
  return `<section class="${classes.join(" ")}" data-index="${i + 1}">\n${html}${notesHtml}\n</section>`;
}

export function build(src) {
  return buildDeck(src).html;
}

export function buildDeck(src) {
  const { meta, body } = parseFrontmatter(src);
  const slides = splitSlides(body).map(renderSlide);
  return { html: renderDocument(meta, slides), slides: slides.length };
}

function loadTheme(slug) {
  const { themes } = JSON.parse(readFileSync(join(themesDir, "index.json"), "utf8"));
  const theme = themes.find((t) => t.slug === slug) ?? themes.find((t) => t.slug === "light");
  const file = join(themesDir, theme.slug, "theme.css");
  const css = existsSync(file) ? readFileSync(file, "utf8") : "";
  const i = css.indexOf("/* @after-base");
  return { theme, cssBefore: i < 0 ? css : css.slice(0, i), cssAfter: i < 0 ? "" : css.slice(i) };
}

function renderDocument(meta, slides) {
  const css = readFileSync(join(runtimeDir, "webdeck.css"), "utf8");
  const js = readFileSync(join(runtimeDir, "webdeck.js"), "utf8");
  const title = meta.title || "WebDeck";
  const { theme, cssBefore, cssAfter } = loadTheme(meta.theme);
  const fonts = theme.fonts ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="${theme.fonts}" rel="stylesheet">\n` : "";
  return `<!DOCTYPE html>
<html lang="${esc(meta.lang || "zh-CN")}"${/^(ar|he|fa|ur)(-|$)/i.test(meta.lang || "") ? ' dir="rtl"' : ""} data-theme="${theme.slug}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="webdeck">
<title>${esc(title)}</title>
${meta.description ? `<meta name="description" content="${esc(meta.description)}">\n` : ""}${fonts}<style>
${cssBefore}${css}
${cssAfter}</style>
</head>
<body>
<main class="wd-deck">
${slides.join("\n\n")}
</main>
<script>
${js}
</script>
</body>
</html>
`;
}

function cmdBuild(args) {
  const input = args.find((a) => !a.startsWith("-") && args[args.indexOf(a) - 1] !== "-o");
  if (!input) { console.error(USAGE); process.exit(1); }
  const oi = args.indexOf("-o");
  const out = oi >= 0 ? args[oi + 1] : join(dirname(input), basename(input, extname(input)) + ".html");
  const run = () => {
    try {
      const { html, slides } = buildDeck(readFileSync(input, "utf8"));
      writeFileSync(out, html);
      const count = slides;
      console.log(`✓ ${out}  (${count} slides, ${(html.length / 1024).toFixed(1)} KB)`);
    } catch (e) { console.error("✗ build failed:", e.message); }
  };
  run();
  if (args.includes("--watch")) {
    console.log("watching", input);
    watch(input, { persistent: true }, () => run());
  }
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "build") cmdBuild(rest);
else if (cmd) { console.error(`unknown command: ${cmd}\n\n${USAGE}`); process.exit(1); }
else if (import.meta.url === `file://${process.argv[1]}`) console.log(USAGE);
