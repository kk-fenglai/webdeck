#!/usr/bin/env node
// Checks in a real browser that no text of a chart is cut off by its drawing. Every sample in examples/fixtures/numbers/charts.json
// is drawn as bars and as a line, in every theme, with the theme's web fonts and again without them, on a desktop, on a phone,
// presented, and in the PDF the site exports.
//   CHROMIUM_PATH=/path/to/chrome node --import tsx scripts/verify-charts.mjs [--shots dir] [slug ...]
// --shots also saves pictures of a few of the charts and the PDFs. It fails when a text is cut, and lists the widest characters it met.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDeck, themeIndex } from "../packages/deck/src/index.ts";
import { themeCss } from "../packages/deck/src/theme-css.ts";
import { renderPdf } from "../apps/web/lib/slides/pdf.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const web = createRequire(join(root, "apps/web/package.json"));
const { chromium } = web("playwright-core");
const { getDocumentProxy } = await import(web.resolve("unpdf"));
assert.ok(process.env.CHROMIUM_PATH, "set CHROMIUM_PATH");

const args = process.argv.slice(2);
const si = args.indexOf("--shots");
const shots = si >= 0 && resolve(args.splice(si, 2)[1]);
const PICTURED = ["percent, line", "percent, bar", "six digits, line", "ten digits, bar", "the longest whole number a cell keeps exactly, line", "long names at both ends, bar", "seven series, bar", "right to left, line"];
const slugs = args.length ? args : themeIndex.map((t) => t.slug);
if (shots) mkdirSync(shots, { recursive: true });

const { numbers, shapes } = JSON.parse(readFileSync(join(root, "examples/fixtures/numbers/charts.json"), "utf8"));
const samples = [
  ...numbers.map((n) => ({ ...n, categories: ["一月", "二月", "三月"], series: [{ name: "Sales", values: n.values }] })),
  ...shapes,
].flatMap((s) => ["bar", "line"].map((type) => ({ ...s, type, title: `${s.name}, ${type}` })));

/** One deck of the samples in one writing direction, a chart to a slide. */
function deck(slug, lang, list) {
  const values = {}, charts = {};
  list.forEach((s, i) => {
    const series = s.series.map((x, k) => ({ name: x.name, valueKeys: x.values.map((value, j) => { const key = `c${i}_${k}_${j}`; values[key] = { key, label: key, value, unit: s.unit, source: null, edited: null }; return key; }) }));
    charts[`c${i}`] = { key: `c${i}`, type: s.type, title: s.title, categories: s.categories, series };
  });
  return buildDeck(list.map((s, i) => `## ${s.title}\n\n{{chart:c${i}}}`).join("\n\n---\n\n"), { meta: { title: "Charts", lang, theme: slug }, for: "readers", data: { values, charts }, themeCss }).html;
}

/** The charts on screen: how far each text's ink reaches past its drawing, in units of the drawing, and how wide the texts are. */
const measure = () => {
  const pen = document.createElement("canvas").getContext("2d");
  window.__widths ??= {};
  return [...document.querySelectorAll(".slide")].map((slide) => {
    const svg = [...slide.querySelectorAll(".wd-chart svg")].find((g) => g.getClientRects().length);
    if (!svg) return null;
    const { width: w, height: h } = svg.viewBox.baseVal;
    return [...svg.querySelectorAll("text")].map((t) => {
      const style = getComputedStyle(t), box = t.getBBox(), y = Number(t.getAttribute("y")), size = parseFloat(style.fontSize);
      pen.font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`;
      for (const c of t.textContent) window.__widths[c] ??= pen.measureText(c).width / size;
      const ink = pen.measureText(t.textContent);
      return {
        text: t.textContent, size, width: box.width, anchor: t.getAttribute("text-anchor") ?? "start",
        past: Math.max(-box.x, box.x + box.width - w, ink.actualBoundingBoxAscent - y, y + ink.actualBoundingBoxDescent - h),
      };
    });
  });
};

const VIEWS = { desktop: { width: 1366, height: 900 }, phone: { width: 390, height: 844 }, presented: { width: 1366, height: 900, mode: "present" } };
const problems = [];
let texts = 0;
/** The least room any axis number had left of it, by where it was seen. */
const spare = {};
/** Per character, its greatest width in ems and where that was. */
const widest = {};
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });

async function look(at, html, list, { width, height, mode, online }) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
  if (!online) await context.route(/^https?:/, (r) => r.abort());
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: "load" });
  if (mode) await page.evaluate((m) => window.webdeck.setMode(m), mode);
  await page.evaluate(() => document.fonts.ready);
  if (online) {
    const failed = await page.evaluate(() => [...document.fonts].filter((f) => f.status === "error").length + (document.querySelector('link[rel="stylesheet"]') && !document.fonts.size ? 1 : 0));
    if (failed) problems.push(`${at}: the theme's fonts did not load, so they were not measured`);
  }
  const drawn = [];
  if (mode === "present") {
    for (let i = 0; i < list.length; i++) {
      await page.evaluate((n) => window.webdeck.go(n), i + 1);
      drawn.push((await page.evaluate(measure))[i]);
    }
  } else drawn.push(...await page.evaluate(measure));
  for (const [c, em] of Object.entries(await page.evaluate(() => window.__widths))) if (em > (widest[c]?.em ?? 0)) widest[c] = { em, at };
  drawn.forEach((chart, i) => {
    if (!chart?.length) return problems.push(`${at}: “${list[i].title}” is not on screen`);
    for (const t of chart) {
      texts++;
      if (t.past > 0) problems.push(`${at}: “${list[i].title}” cuts ${t.past.toFixed(1)} units off “${t.text}”`);
      if (t.anchor === "end") spare[at] = Math.min(spare[at] ?? Infinity, -t.past);
    }
    for (const n of [...(list[i].type === "bar" ? list[i].shown ?? [] : []), ...(chart.some((t) => t.anchor === "end") ? list[i].axis ?? [] : [])]) {
      if (!chart.some((t) => t.text === n)) problems.push(`${at}: “${list[i].title}” does not say ${n}`);
    }
  });
  for (const [i, s] of list.entries()) if (shots && !mode && PICTURED.includes(s.title)) await page.locator(".wd-chart").nth(i).screenshot({ path: join(shots, `${`${at} ${s.title}`.replace(/\W+/g, "-")}.png`) });
  await context.close();
}

/** The PDF the site exports: Chromium leaves out the characters a drawing cuts off, so what its text lacks was cut. */
async function print(at, html, list) {
  const { pdf: bytes } = await renderPdf(html, async () => null, AbortSignal.timeout(50_000));
  if (shots) writeFileSync(join(shots, `${at.replace(/\W+/g, "-")}.pdf`), bytes);
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  if (doc.numPages !== list.length) problems.push(`${at}: ${doc.numPages} pages for ${list.length} slides`);
  for (let i = 0; i < list.length; i++) {
    const items = (await (await doc.getPage(i + 1)).getTextContent()).items.map((t) => (t.str ?? "").normalize("NFKC"));
    const line = items.join("");
    // a number is an item of its own, so 99,499 does not pass for 199,499; its unit is another when it takes another font
    const want = [...list[i].axis ?? [], ...(list[i].type === "bar" ? list[i].shown ?? [] : [])];
    for (const n of want) {
      texts++;
      const digits = n.match(/^-?[\d.,]+/)[0];
      const least = want.filter((x) => x.startsWith(digits) && !/^[\d.,]/.test(x.slice(digits.length))).length;
      if (!line.includes(n) || items.filter((t) => t.match(/^-?[\d.,]+/)?.[0] === digits).length < least) problems.push(`${at}: “${list[i].title}” lacks ${n}: ${items.filter((t) => /\d/.test(t)).join(" | ")}`);
    }
  }
}

try {
  process.chdir(join(root, "apps/web"));
  const looks = [], prints = [];
  for (const slug of slugs) for (const [lang, list] of [["zh-CN", samples.filter((s) => !s.lang)], ["ar", samples.filter((s) => s.lang === "ar")]]) {
    const html = deck(slug, lang, list);
    for (const online of [true, false]) for (const [where, view] of Object.entries(VIEWS)) looks.push(() => look(`${slug} ${lang} ${where}${online ? "" : " without web fonts"}`, html, list, { ...view, online }));
    prints.push(() => print(`${slug} ${lang} PDF`, html, list));
  }
  // pages share one browser; each PDF starts its own, so those go one at a time
  await Promise.all(Array.from({ length: 4 }, async () => { for (let job; (job = looks.shift());) await job(); }));
  for (const job of prints) await job();
} finally {
  await browser.close();
}
console.log(Object.entries(spare).map(([at, n]) => `${at}: ${n.toFixed(1)} units to spare left of the axis numbers`).join("\n"));
for (const [name, like] of [["digits", /\d/], ["comma and point", /[,.]/], ["minus", /-/], ["%", /%/], ["capitals", /[A-Z]/], ["small letters", /[a-z]/], ["Chinese", /[\u4e00-\u9fff]/], ["legend square", /■/], ["Arabic", /[\u0600-\u06ff]/]]) {
  const [c, top] = Object.entries(widest).filter(([c]) => like.test(c)).sort((a, b) => b[1].em - a[1].em)[0] ?? [];
  if (top) console.log(`widest of ${name}: ${top.em.toFixed(3)} em (${c}, ${top.at})`);
}
if (problems.length) {
  problems.sort();
  console.error(problems.map((p) => `✗ ${p}`).join("\n"));
  process.exit(1);
} else console.log(`✓ ${texts} texts in ${slugs.length} themes: none is cut off`);
