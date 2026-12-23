// node --import tsx walk.mjs <old dir> <new dir> <out dir>: what of the charts' text a reader does not see, page by page.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { namedAs, publicHtml } from "../../apps/web/lib/public-html.ts";
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { chromium } = web("playwright-core");
const { createCanvas, loadImage } = web("@napi-rs/canvas");
const [oldDir, newDir, out] = process.argv.slice(2);
mkdirSync(join(out, "shots"), { recursive: true });

// noPhone: links from before charts had a drawing for phones
const RUNS = [
  { name: "old link as stored", dir: oldDir, raw: true, online: true },
  { name: "old link as served", dir: oldDir, online: true },
  { name: "older link as stored", dir: oldDir, raw: true, online: true, noPhone: true },
  { name: "older link as served", dir: oldDir, online: true, noPhone: true },
  { name: "old link as stored, no web fonts", dir: oldDir, raw: true, online: false },
  { name: "old link as served, no web fonts", dir: oldDir, online: false },
  { name: "older link as served, no web fonts", dir: oldDir, online: false, noPhone: true },
  { name: "new link as served", dir: newDir, online: true },
  { name: "new link as served, no web fonts", dir: newDir, online: false },
];
const VIEWS = { desktop: [1366, 900], phone: [390, 844], presented: [1366, 900] };
const PICTURED = { zh: ["percent, line", "six digits, line", "ten digits, bar", "the longest whole number a cell keeps exactly, line", "long names at both ends, bar", "seven series, bar"], ar: ["right to left, line"] };
const PICTURED_THEMES = ["vault", "light", "cobalt-grid"];

/** Of all slides, or of the one presented. */
const look = (only = -1) => `(() => {
  const seen = (e) => e.getClientRects().length > 0, out = [], style = (e) => getComputedStyle(e);
  document.querySelectorAll(".slide").forEach((slide, i) => {
    if (${only} >= 0 && i !== ${only} || !seen(slide)) return;
    const words = [...slide.querySelectorAll("h2,h3,p,figcaption")].filter(seen).flatMap((e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].map((q) => ({ q, t: e.textContent.slice(0, 24) })); });
    for (const s of slide.querySelectorAll(".wd-chart svg")) if (seen(s)) for (const x of s.querySelectorAll("text")) {
      const a = x.getBoundingClientRect();
      let cut = 0, where = "", scrolls = false;
      const see = (n, w) => { if (n > cut) { cut = n; where = w; } };
      for (let e = s; e && e !== document.body; e = e.parentElement) {
        const { overflowX, direction } = style(e);
        if (overflowX === "visible") continue;
        const c = e.getBoundingClientRect(), auto = overflowX === "auto", more = auto ? e.scrollWidth - e.clientWidth : 0, rtl = direction === "rtl";
        const name = e === s ? "the drawing" : e.classList.contains("wd-chart") ? "the scroll box" : "the slide";
        see(c.left - e.scrollLeft - (rtl ? more : 0) - a.left, "left of " + name);
        see(a.right - (c.right - e.scrollLeft + (rtl ? 0 : more)), "right of " + name);
        if (auto) { scrolls = true; break; }
      }
      if (!scrolls) { see(-a.left, "left of the screen"); see(a.right - innerWidth, "right of the screen"); }
      const over = scrolls || cut > 0.6 ? undefined : words.find(({ q }) => Math.min(a.right, q.right) - Math.max(a.left, q.left) > 1 && Math.min(a.bottom, q.bottom) - Math.max(a.top, q.top) > 3);
      out.push({ i, text: x.textContent, cut: cut > 0.6 ? cut : 0, where, over: over && over.t });
    }
  });
  return { out, wider: document.documentElement.scrollWidth - innerWidth };
})()`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });
const results = RUNS.map((r) => ({ ...r, texts: 0, pages: 0, cut: {}, wide: {}, issues: new Map() }));
const count = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };
const shot = (run, slug, view, title) => join(out, "shots", `${`${slug} ${view} ${title} ${run.name}`.replace(/\W+/g, "-")}.png`);

async function visit(run, file, view) {
  const [slug, lang] = file.split("."), [width, height] = VIEWS[view];
  let html = readFileSync(join(run.dir, file), "utf8");
  // a translation goes out under the title of the page it belongs to
  if (lang !== "zh") html = namedAs(readFileSync(join(run.dir, `${slug}.zh.html`), "utf8"), html);
  if (run.noPhone) html = html.replace(/<svg class="wd-phone"[^]*?<\/svg>/g, "").replaceAll(" data-phone>", ">");
  if (!run.raw) html = publicHtml(html, null);
  const titles = JSON.parse(readFileSync(join(run.dir, "titles.json"), "utf8"))[lang];
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
  if (!run.online) await context.route(/^https?:/, (r) => r.abort());
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: "load", timeout: 90_000 });
  await page.evaluate("document.fonts.ready.then(() => {})");
  if (run.online && await page.evaluate(`!!document.querySelector('link[rel="stylesheet"]') && !document.fonts.size`)) throw new Error(`${file}: the web fonts did not load`);
  const looks = [];
  if (view === "presented") {
    await page.evaluate(`window.webdeck.setMode("present")`);
    for (let i = 0; i < titles.length * 2; i++) {
      await page.evaluate(`window.webdeck.go(${i + 1})`);
      looks.push(await page.evaluate(look(i)));
    }
  } else looks.push(await page.evaluate(look()));
  run.pages++;
  for (const { out: texts, wider } of looks) {
    if (!texts.length) throw new Error(`${run.name}, ${file}, ${view}: no chart text on screen`);
    if (wider > 0) run.wide[`${view} ${slug}.${lang}`] = wider;
    for (const o of texts) {
      run.texts++;
      if (!o.cut && !o.over) continue;
      count(run.cut, `${slug} ${view}`);
      const what = `${view}, ${titles[o.i >> 1].replace(/, (bar|line)$/, "")}${o.i % 2 ? ", beside text" : ""}: “${o.text}” ${o.cut ? `cut, ${o.where}` : `over “${o.over}”`}`;
      const was = run.issues.get(what) ?? { most: 0, pages: new Set() };
      was.most = Math.max(was.most, o.cut);
      was.pages.add(`${slug}.${lang}`);
      run.issues.set(what, was);
    }
  }
  if (run.online && view !== "presented" && PICTURED_THEMES.includes(slug)) for (const title of PICTURED[lang] ?? []) {
    await page.evaluate(`document.querySelectorAll(".slide")[${titles.indexOf(title) * 2}].querySelector(".wd-chart").scrollIntoView({ block: "center" })`);
    await page.waitForTimeout(150);
    await page.screenshot({ path: shot(run, slug, view, title) });
  }
  await context.close();
}

// a page without phone drawings differs on a phone alone, and a translation without web fonts from its original in no chart
const jobs = results.flatMap((run) => readdirSync(run.dir).filter((f) => f.endsWith(".html") && (run.online || !f.endsWith(".en.html")))
  .flatMap((f) => (run.noPhone ? ["phone"] : Object.keys(VIEWS)).map((view) => () => visit(run, f, view))));
await Promise.all(Array.from({ length: 4 }, async () => { for (let job; (job = jobs.shift());) await job(); }));
await browser.close();

/** One sheet per theme and screen: a sample to a row, a run to a column. */
for (const slug of PICTURED_THEMES) for (const [view, w] of [["desktop", 520], ["phone", 300]]) {
  const runs = results.filter((r) => r.online && (view === "phone" || !r.noPhone)), rows = Object.values(PICTURED).flat(), h = Math.round((w * VIEWS[view][1]) / VIEWS[view][0]);
  const canvas = createCanvas(runs.length * (w + 8), rows.length * (h + 8)), pen = canvas.getContext("2d");
  pen.fillStyle = "#f0a"; pen.fillRect(0, 0, canvas.width, canvas.height);
  for (const [y, title] of rows.entries()) for (const [x, run] of runs.entries()) pen.drawImage(await loadImage(shot(run, slug, view, title)), x * (w + 8), y * (h + 8), w, h);
  writeFileSync(join(out, `sheet-${slug}-${view}.png`), canvas.toBuffer("image/png"));
}

const slugs = [...new Set(readdirSync(oldDir).filter((f) => f.endsWith(".html")).map((f) => f.split(".")[0]))];
const lines = [`Texts a reader does not see whole, or that lie over other text (desktop / phone / presented)`, "", `| | ${results.map((r) => r.name).join(" | ")} |`, `|---|${results.map(() => "---").join("|")}|`,
  ...slugs.map((s) => `| ${s} | ${results.map((r) => Object.keys(VIEWS).map((v) => (r.noPhone && v !== "phone" ? "-" : r.cut[`${s} ${v}`] ?? 0)).join(" / ")).join(" | ")} |`),
  `| texts, pages | ${results.map((r) => `${r.texts}, ${r.pages}`).join(" | ")} |`,
  `| pages that scroll sideways, most px | ${results.map((r) => `${Object.keys(r.wide).length}, ${Math.max(0, ...Object.values(r.wide))}`).join(" | ")} |`, ""];
for (const r of results) if (!r.raw) lines.push(`## ${r.name}`, "", ...[...r.issues].sort().map(([k, v]) => `- ${k}${v.most ? `, at most ${v.most.toFixed(1)} px` : ""}, ${v.pages.size} pages: ${[...v.pages].join(" ")}`), ...Object.entries(r.wide).map(([k, n]) => `- scrolls sideways by ${n} px: ${k}`), "");
writeFileSync(join(out, "result.md"), lines.join("\n"));
console.log(lines.join("\n"));
const blind = slugs.filter((s) => !(results[0].cut[`${s} desktop`] && results[2].cut[`${s} phone`] && results[0].cut[`${s} presented`]));
if (blind.length) { console.error(`the old charts are not found cut in ${blind.join(", ")}, so the check proves nothing there`); process.exit(1); }
