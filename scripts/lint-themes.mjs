#!/usr/bin/env node
// Checks themes/ against the rules in themes/README.md. Exit 1 on any error.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = process.argv[2] ? resolve(process.argv[2]) : join(root, "themes");
const errors = [];
const fail = (where, msg) => errors.push(`${where}: ${msg}`);

const REQUIRED = ["slug", "name", "tagline", "mood", "tone", "formality", "density", "scheme", "best_for", "avoid_for", "fonts", "brand"];
const OVERUSED_FONTS = ["Inter", "Roboto", "Arial", "Helvetica", "Space Grotesk", "system-ui", "-apple-system", "Poppins", "Montserrat", "Open Sans"];
const LEGACY = new Set(["light", "dark"]);
const CARD_MAX_LINES = 60;

const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
const slugs = index.themes.map((t) => t.slug);
const folders = readdirSync(dir).filter((f) => statSync(join(dir, f)).isDirectory());

for (const f of folders) if (!slugs.includes(f)) fail(`themes/${f}`, "folder is not listed in index.json");
for (const s of slugs) if (slugs.indexOf(s) !== slugs.lastIndexOf(s)) fail("index.json", `duplicate slug ${s}`);

for (const t of index.themes) {
  const at = `themes/${t.slug}`;
  for (const k of REQUIRED) if (!(k in t)) fail(`index.json[${t.slug}]`, `missing field ${k}`);
  if (t.fonts !== null && !/^https:\/\/fonts\.googleapis\.com\/css2\?/.test(t.fonts)) fail(`index.json[${t.slug}]`, "fonts must be a Google Fonts css2 URL or null");

  const cssFile = join(dir, t.slug, "theme.css");
  if (!existsSync(cssFile)) { if (t.slug !== "light") fail(at, "missing theme.css"); continue; }
  const css = readFileSync(cssFile, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  // every rule must be scoped to this theme, so one deck's CSS can never leak into another
  for (const m of css.matchAll(/(^|[{}])\s*([^{}@\s][^{}]*?)\s*\{/g)) {
    for (const sel of m[2].split(",").map((s) => s.trim()).filter(Boolean)) {
      if (!sel.replace(/^html/, "").startsWith(`[data-theme="${t.slug}"]`)) fail(`${at}/theme.css`, `selector not scoped to [data-theme="${t.slug}"]: ${sel}`);
    }
  }

  for (const n of [1, 2, 3, 4]) if (!new RegExp(`--wd-chart-${n}\\s*:`).test(css)) fail(`${at}/theme.css`, `missing --wd-chart-${n} (series colour for report charts)`);

  // The web form is one fluid layout for desktop and phone, so a theme that sets px sizes for the 16:9 canvas must restyle
  // itself under body.wd-web. Those rules stay on screen (the PDF prints fixed 16:9 pages while body.wd-web is still set),
  // and the old phone "article mode" (body.wd-read under a max-width query) is gone from the runtime.
  const MEDIA = /@media([^{]*)\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g;
  const outsideMedia = css.replace(MEDIA, "");
  if (/font-size\s*:\s*\d+px/.test(outsideMedia) && !/body\.wd-web/.test(css)) {
    fail(`${at}/theme.css`, "sets px font sizes but has no body.wd-web rules for the web form");
  }
  if (/\.wd-web/.test(outsideMedia)) fail(`${at}/theme.css`, "body.wd-web rules must be inside @media screen, or they change the printed 16:9 pages");
  for (const [, query, body] of css.matchAll(MEDIA)) {
    if (/\.wd-web/.test(body) && !/\bscreen\b/.test(query)) fail(`${at}/theme.css`, `body.wd-web rules must be inside @media screen, found in @media ${query.trim()}`);
    if (/max-width/.test(query) && /body\.wd-read/.test(body)) fail(`${at}/theme.css`, `@media ${query.trim()} still styles body.wd-read (the removed phone article mode); move what is needed to body.wd-web`);
  }

  if (!LEGACY.has(t.slug)) {
    for (const m of css.matchAll(/--wd-(?:font|serif|display)\s*:\s*([^;]+);/g)) {
      const first = m[1].split(",")[0].trim().replace(/["']/g, "");
      if (OVERUSED_FONTS.includes(first)) fail(`${at}/theme.css`, `primary font "${first}" is on the overused list`);
    }
    if (/filter\s*:\s*blur/.test(css) && /radial-gradient/.test(css)) fail(`${at}/theme.css`, "blurred radial-gradient blobs read as generic AI decoration");
    for (const hex of css.match(/#[0-9a-f]{6}\b/gi) ?? []) if (isPurple(hex)) fail(`${at}/theme.css`, `purple/violet colour ${hex}`);
    if (!existsSync(join(dir, t.slug, "design.md"))) fail(at, "missing design.md");
    const card = join(dir, t.slug, "card.md");
    if (!existsSync(card)) fail(at, "missing card.md");
    else if (readFileSync(card, "utf8").split("\n").length > CARD_MAX_LINES) fail(`${at}/card.md`, `longer than ${CARD_MAX_LINES} lines; the card is read for every candidate`);
  }
}

function isPurple(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.15 || max < 0.25) return false;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const deg = (h * 60 + 360) % 360;
  return deg >= 255 && deg <= 320;
}

if (errors.length) {
  console.error(errors.map((e) => `✗ ${e}`).join("\n"));
  console.error(`\n${errors.length} problem(s) in ${slugs.length} themes`);
  process.exit(1);
}
console.log(`✓ ${slugs.length} themes pass`);
