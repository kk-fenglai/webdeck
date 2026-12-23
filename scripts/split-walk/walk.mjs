// node --import tsx walk.mjs <dir>: how far each sample slide makes a phone's page scroll sideways, what of it cannot be
// read, and whether desktop, presenting and PDF are the same as before. <dir> holds html/<tree>/ from gen.mjs and trees/main.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { publicHtml as serveNow } from "../../apps/web/lib/public-html.ts";
import { renderPdf } from "../../apps/web/lib/slides/pdf.ts";
const dir = resolve(process.argv[2]);
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { chromium, webkit } = web("playwright-core");
const { createCanvas, loadImage } = web("@napi-rs/canvas");
const { publicHtml: serveBefore } = await import(pathToFileURL(join(dir, "trees/main/apps/web/lib/public-html.ts")).href);

const COLUMNS = "\n  body.wd-web .slide.split { grid-template-columns: 1fr; }\n";
const swap = (to) => (html) => { if (!html.includes(COLUMNS)) throw new Error("the rule to try something else for is not there"); return html.replace(COLUMNS, to); };
const FIT = "\n  body.wd-web .slide.split { grid-template-columns: minmax(0, 1fr); }\n";
/** The same page in different states. `judge`: it has to be right; the others are there to compare with. */
const STATES = {
  stored: { of: (html) => html },
  "served before": { of: (html) => serveBefore(html, null) },
  "served now": { of: (html) => serveNow(html, null), judge: true },
  "try: columns": { of: swap(FIT) },
  "try: columns, break-word": { of: swap(`\n  body.wd-web .slide { overflow-wrap: break-word; }${FIT}`) },
  "try: columns, anywhere": { of: swap(`\n  body.wd-web .slide { overflow-wrap: anywhere; }\n  body.wd-web .slide table { overflow-wrap: break-word; }${FIT}`) },
};
const TREES = ["article", "web", "nophone", "margins", "main", "head"];
const WIDTHS = { 390: 844, 360: 740 };
const cases = JSON.parse(readFileSync(join(dir, "html/head/cases.json"), "utf8"));
const read = (tree, file) => readFileSync(join(dir, "html", tree, file), "utf8");
const pagesOf = (tree) => readdirSync(join(dir, "html", tree)).filter((f) => f.endsWith(".html"));
const slugs = pagesOf("head").filter((f) => f.endsWith(".en.html")).map((f) => f.split(".")[0]);

const inPage = () => {
  const frames = [...document.querySelectorAll(".slide")].map((s) => s.closest(".wd-frame") ?? s), root = document.documentElement;
  const next = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const wide = (e) => getComputedStyle(e).overflowX;
  const texts = (e) => {
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), out = [];
    for (let n; (n = walk.nextNode());) {
      if (!n.data.trim() || n.parentElement.closest(".notes") || !n.parentElement.getClientRects().length) continue;
      const r = document.createRange(); r.selectNodeContents(n);
      for (const q of r.getClientRects()) if (q.width > 1) out.push({ n, q });
    }
    return out;
  };
  window.only = async (i) => { frames.forEach((f, k) => (k === i ? f.style.removeProperty("display") : f.style.setProperty("display", "none", "important"))); scrollTo(0, 0); dispatchEvent(new Event("scroll")); await next(); dispatchEvent(new Event("resize")); await next(); };
  window.toEnd = (i) => frames[i].querySelectorAll("*").forEach((e) => { if (/auto|scroll/.test(wide(e)) && e.scrollWidth > e.clientWidth + 1) e.scrollLeft = getComputedStyle(e).direction === "rtl" ? -1e6 : 1e6; });
  window.look = async (i) => {
    await window.only(i);
    let cut = 0, what = "";
    const see = (n, t) => { if (n > cut) { cut = n; what = t.n.data.trim().slice(0, 30); } };
    for (const t of texts(frames[i])) {
      let scrolls = false;
      for (let e = t.n.parentElement; e && e !== document.body && !scrolls; e = e.parentElement) {
        if (wide(e) === "visible") continue;
        const c = e.getBoundingClientRect(), auto = /auto|scroll/.test(wide(e)), more = auto ? e.scrollWidth - e.clientWidth : 0, rtl = getComputedStyle(e).direction === "rtl";
        see(c.left - e.scrollLeft - (rtl ? more : 0) - t.q.left, t);
        see(t.q.right - (c.right - e.scrollLeft + (rtl ? 0 : more)), t);
        scrolls = more > 1;
        if (scrolls) { see(-c.left, t); see(c.right - Math.max(root.clientWidth, root.scrollWidth), t); }
      }
      if (!scrolls) { const extra = root.scrollWidth - root.clientWidth, rtl = root.dir === "rtl"; see(-(rtl ? extra : 0) - t.q.left, t); see(t.q.right - root.clientWidth - (rtl ? 0 : extra), t); }
    }
    const more = root.scrollWidth - root.clientWidth;
    // really scrolled: the last cell or label has to come into view
    let end = "";
    const boxes = [...frames[i].querySelectorAll("table, .wd-chart, pre")].filter((e) => e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(wide(e)));
    window.toEnd(i);
    for (const b of boxes) {
      const c = b.getBoundingClientRect(), rtl = getComputedStyle(b).direction === "rtl", all = texts(b);
      const last = rtl ? Math.min(...all.map((t) => t.q.left)) : Math.max(...all.map((t) => t.q.right));
      if (rtl ? last < Math.max(0, c.left) - 1 : last > Math.min(root.clientWidth, c.right) + 1) end = `${b.tagName} ends ${Math.round(last)} px, its box ${Math.round(c.left)} to ${Math.round(c.right)}`;
      b.scrollLeft = 0;
    }
    return { more, cut: cut > 1 ? Math.round(cut) : 0, what: cut > 1 ? what : "", end, boxes: boxes.length, hint: !!frames[i].querySelector(".wd-swipe") };
  };
};

async function open(browser, html, size) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: "load", timeout: 90_000 });
  await page.evaluate("document.fonts.ready.then(() => {})");
  await page.evaluate(inPage);
  return { page, close: () => context.close() };
}
const pool = async (jobs, n = 4) => { const left = [...jobs]; await Promise.all(Array.from({ length: n }, async () => { for (let job; (job = left.shift());) await job(); })); };
const engines = { chromium: await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] }), webkit: await webkit.launch() };

// ---- phones
const RUNS = [
  ...TREES.slice(0, 4).flatMap((tree) => ["served before", "served now"].map((state) => ({ tree, state, engine: "chromium", langs: ["en"] }))),
  ...["stored", "served now", "try: columns", "try: columns, break-word", "try: columns, anywhere"].map((state) => ({ tree: "main", state, engine: "chromium", langs: ["en", "ar"] })),
  { tree: "head", state: "served now", engine: "chromium", langs: ["en", "ar"] },
  { tree: "main", state: "stored", engine: "webkit", langs: ["en"] },
  { tree: "head", state: "served now", engine: "webkit", langs: ["en"] },
].map((r) => ({ ...r, name: `${r.tree}, ${r.state}${r.engine === "webkit" ? ", WebKit" : ""}`, got: {} }));
await pool(RUNS.flatMap((run) => pagesOf(run.tree).filter((f) => run.langs.includes(f.split(".")[1])).flatMap((file) => Object.entries(WIDTHS).map(([width, height]) => async () => {
  const { page, close } = await open(engines[run.engine], STATES[run.state].of(read(run.tree, file)), [+width, height]);
  for (const [i, name] of cases.entries()) run.got[`${file.replace(".html", "")} ${width} ${name}`] = await page.evaluate((k) => window.look(k), i);
  await close();
}))));

const most = (run, test, of = (g) => g.more) => { const l = Object.entries(run.got).filter(([k]) => test(k)).map(([, g]) => of(g)); return l.length ? Math.max(...l) : "-"; };
const table = (title, heads, rows) => console.log([`\n## ${title}`, "", `| | ${heads.join(" | ")} |`, `|---|${heads.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n"));
for (const kind of ["split", "one column", "centred", "quote", "cover"]) for (const width of Object.keys(WIDTHS))
  table(`${kind}: most px the page scrolls sideways, ${width} px wide`, RUNS.map((r) => r.name), slugs.map((s) => [s, ...RUNS.map((r) => most(r, (k) => k.startsWith(`${s}.`) && k.includes(` ${width} ${kind}:`)))]));
for (const name of ["main, stored", "main, try: columns", "main, try: columns, anywhere", "head, served now"]) {
  const run = RUNS.find((r) => r.name === name);
  table(`${name}, English, 390 px: by slide`, slugs, cases.map((c) => [c, ...slugs.map((s) => { const g = run.got[`${s}.en 390 ${c}`]; return `${g.more}${g.cut ? ` cut ${g.cut}` : ""}`; })]));
}

// ---- what has to be right
let planned = 0, ran = 0, passed = 0;
const failed = [];
const check = (ok, what) => { ran++; if (ok) passed++; else failed.push(what); };
for (const run of RUNS.filter((r) => STATES[r.state].judge)) {
  const before = RUNS.find((r) => r.tree === run.tree && r.engine === run.engine && r.state === "served before");
  planned += pagesOf(run.tree).filter((f) => run.langs.includes(f.split(".")[1])).length * Object.keys(WIDTHS).length * cases.filter((c) => c.startsWith("split:")).length;
  for (const [k, g] of Object.entries(run.got)) if (k.includes(" split:")) {
    const was = before?.got[k].cut ?? 0;
    check(g.more <= 0 && g.cut <= was && !g.end, `${run.name}: ${k}: the page scrolls ${g.more} px${g.cut > was ? `, ${g.cut} px of “${g.what}” cannot be reached` : ""}${g.end && `, ${g.end}`}`);
  }
}
{
  const head = RUNS.find((r) => r.name === "head, served now"), wide = ["split: chart", "split: table"];
  planned += slugs.length * wide.length;
  for (const s of slugs) for (const c of wide) { const g = head.got[`${s}.en 390 ${c}`]; check(g.boxes > 0 && g.hint, `${s}: ${c} scrolls in its own box and says so: ${JSON.stringify(g)}`); }
}
const other = {};
for (const run of RUNS.filter((r) => r.tree === "head")) for (const [k, g] of Object.entries(run.got)) if (!k.includes(" split:") && (g.more > 0 || g.cut || g.end)) (other[`${k.replace(/^\S+ \d+ /, "")}${run.engine === "webkit" ? " (WebKit)" : ""}`] ??= []).push(`${k.match(/^\S+ \d+/)[0]} ${g.more}${g.cut ? ` cut ${g.cut}` : ""}`);
console.log("\n## Still scrolling or cut on slides that are not split, with the code of this branch");
for (const [k, l] of Object.entries(other)) console.log(`- ${k}: ${l.length} pages: ${l.slice(0, 12).join("; ")}`);

// ---- the same as before
async function shots(html, size, mode, wanted = cases.map((_, i) => i)) {
  const { page, close } = await open(engines.chromium, html, size), out = [];
  if (mode === "present") await page.evaluate(`window.webdeck.setMode("present")`);
  for (const i of wanted) {
    if (mode === "present") { await page.evaluate(`window.webdeck.go(${i + 1})`); await page.waitForTimeout(350); }
    else { await page.evaluate((k) => window.only(k), i); await page.waitForTimeout(30); }
    out.push(await page.screenshot());
  }
  await close();
  return out;
}
const differ = async (a, b) => {
  if (a.equals(b)) return 0;
  const px = async (x) => { const i = await loadImage(x), c = createCanvas(i.width, i.height).getContext("2d"); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height).data; };
  const [p, q] = [await px(a), await px(b)];
  if (p.length !== q.length) return -1;
  let n = 0;
  for (let i = 0; i < p.length; i += 4) if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2]) n++;
  return n;
};
const same = { "web 1366": 0, "web 768": 0, "present 1366": 0, "old links, web 1366": 0 };
const compare = (label, what, a, b, size, mode) => async () => {
  planned += cases.length;
  const [x, y] = [await shots(a, size, mode), await shots(b, size, mode)];
  for (const [i, c] of cases.entries()) { const n = await differ(x[i], y[i]); check(n === 0, `${label}: ${what}: ${c}: ${n} pixels differ`); same[label] += n === 0; }
};
await pool([
  ...slugs.flatMap((s) => [["web 1366", [1366, 900], "web"], ["web 768", [768, 1024], "web"], ["present 1366", [1366, 900], "present"]].map(([label, size, mode]) => compare(label, s, read("main", `${s}.en.html`), read("head", `${s}.en.html`), size, mode))),
  ...TREES.slice(0, 4).flatMap((tree) => pagesOf(tree).filter((f) => f.endsWith(".en.html")).map((f) => compare("old links, web 1366", `${tree} ${f}`, STATES["served before"].of(read(tree, f)), STATES["served now"].of(read(tree, f)), [1366, 900], "web"))),
]);
console.log("\n## Slides pixel for pixel as before:", JSON.stringify(same));

// a slide that already fitted looks as it did on a phone too; a word that is now broken is the one change expected
const changed = [];
let kept = 0;
await pool(slugs.map((s) => async () => {
  const run = RUNS.find((r) => r.name === "main, stored"), fitted = cases.flatMap((c, i) => (run.got[`${s}.en 390 ${c}`].more <= 0 ? [i] : []));
  const [x, y] = [await shots(read("main", `${s}.en.html`), [390, 844], "web", fitted), await shots(read("head", `${s}.en.html`), [390, 844], "web", fitted)];
  for (const [k, i] of fitted.entries()) { const n = await differ(x[k], y[k]); if (n) changed.push(`${s}: ${cases[i]}: ${n} pixels`); else kept++; }
}));
console.log(`\n## Slides that fitted a phone before: ${kept} look the same, ${changed.length} do not`, changed.join("; "));

// ---- PDF
const { getDocumentProxy, getResolvedPDFJS } = await import(pathToFileURL(web.resolve("unpdf")).href), { OPS } = await getResolvedPDFJS();
async function pdfPages(bytes) {
  const doc = await getDocumentProxy(new Uint8Array(bytes)), out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n), ops = await p.getOperatorList();
    out.push({ size: p.view.slice(2).join("x"), pictures: ops.fnArray.filter((f) => f === OPS.paintImageXObject).length, shapes: ops.fnArray.length, text: (await p.getTextContent()).items.map((t) => t.str).join("|") });
  }
  return out;
}
mkdirSync(join(dir, "pdf"), { recursive: true });
let pdfSeen = { pages: 0, pictures: 0, characters: 0 };
await pool(slugs.map((s) => async () => {
  planned += 2;
  const [a, b] = [Buffer.from(await renderPdf(read("main", `${s}.en.html`), async () => null)), Buffer.from(await renderPdf(read("head", `${s}.en.html`), async () => null))];
  const [x, y] = [await pdfPages(a), await pdfPages(b)];
  check(x.length === cases.length && JSON.stringify(x) === JSON.stringify(y), `PDF ${s}: pages, text or pictures differ (${x.length} and ${y.length} pages)`);
  for (const p of y) { pdfSeen.pages++; pdfSeen.pictures += p.pictures; pdfSeen.characters += p.text.length; }
  const raster = (name, bytes) => { const f = join(dir, "pdf", `${s}-${name}`); writeFileSync(`${f}.pdf`, bytes); return execFileSync("pdftoppm", ["-r", "48", `${f}.pdf`], { maxBuffer: 1 << 30 }); };
  check(raster("before", a).equals(raster("now", b)), `PDF ${s}: the pages look different`);
}), 2);
console.log("\n## PDF, this branch:", JSON.stringify(pdfSeen));

// ---- pictures: before, now, now with every box scrolled to its end
const PICTURED = [["vault", "split: chart"], ["signal", "split: table"], ["light", "split: url"], ["vellum", "split: code"], ["cobalt-grid", "split: long word in the title"], ["biennale-yellow", "split: table and chart"]];
const w = 273, h = 591, sheet = createCanvas(3 * (w + 8), PICTURED.length * (h + 8)), pen = sheet.getContext("2d");
pen.fillStyle = "#f0a"; pen.fillRect(0, 0, sheet.width, sheet.height);
for (const [y, [s, c]] of PICTURED.entries()) for (const [x, tree] of ["main", "head", "head"].entries()) {
  const { page, close } = await open(engines.chromium, read(tree, `${s}.en.html`), [390, 844]), i = cases.indexOf(c);
  await page.evaluate((k) => window.only(k), i);
  if (x === 2) { await page.evaluate((k) => window.toEnd(k), i); await page.evaluate("scrollTo(0, document.documentElement.scrollHeight)"); }
  await page.waitForTimeout(400);
  pen.drawImage(await loadImage(await page.screenshot()), x * (w + 8), y * (h + 8), w, h);
  await close();
}
for (const line of sheet.toBuffer("image/webp", 70).toString("base64").match(/.{1,4000}/g)) console.log(`SHOT phone-split.webp ${line}`);
await Promise.all(Object.values(engines).map((b) => b.close()));

for (const f of failed.slice(0, 80)) console.log(`FAIL ${f}`);
if (failed.length > 80) console.log(`… and ${failed.length - 80} more`);
console.log(`\n应有 ${planned} 条，实际执行 ${ran} 条，通过 ${passed} 条`);
process.exit(planned === ran && ran === passed ? 0 : 1);
