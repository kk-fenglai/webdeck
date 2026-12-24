#!/usr/bin/env node
// Drives the runtime's web form in a real browser, on a built deck opened from disk (no server needed).
//   CHROMIUM_PATH=/path/to/chrome node scripts/e2e-web-form.mjs [--out dir]
// The deck is the report fixture (charts, live values) plus a slide with a 14-row table, which no fixture has.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const oi = process.argv.indexOf("--out");
const out = resolve(oi >= 0 ? process.argv[oi + 1] : join(tmpdir(), "webdeck-e2e-web-form"));
mkdirSync(out, { recursive: true });

const LONG_TABLE = `\n---\n\n## 各区域订单\n\n| 区域 | 订单 | 同比 |\n| --- | --- | --- |\n${Array.from({ length: 14 }, (_, i) => `| 区域 ${i + 1} | ${(i + 3) * 110} | ${i + 2}% |`).join("\n")}\n`;
const build = (name, md, dataFile) => {
  writeFileSync(join(out, `${name}.md`), md);
  if (dataFile) copyFileSync(dataFile, join(out, `${name}.data.json`));
  execFileSync(join(root, "node_modules/.bin/tsx"), [join(root, "scripts/build-deck.ts"), join(out, `${name}.md`), join(out, `${name}.html`)]);
  return `file://${join(out, `${name}.html`)}`;
};
execFileSync("node", [join(root, "packages/deck/scripts/gen-runtime.mjs")]);
const fx = join(root, "examples/fixtures");
const zh = build("report", readFileSync(join(fx, "report-zh.md"), "utf8").replace(/^theme:.*$/m, "theme: vault") + LONG_TABLE, join(fx, "report-zh.data.json"));
const en = build("proposal", readFileSync(join(fx, "proposal-filled.md"), "utf8"));
const pin = (mode) => {
  const file = join(out, `pinned-${mode}.html`);
  writeFileSync(file, readFileSync(join(out, "report.html"), "utf8").replace("</head>", `<meta name="webdeck:mode" content="${mode}"></head>`));
  return `file://${file}`;
};

let step = 0;
const ok = (msg) => console.log(`ok ${++step}  ${msg}`);
function assert(cond, msg) { if (!cond) throw new Error(`FAIL: ${msg}`); }
const eq = (got, want, msg) => assert(JSON.stringify(got) === JSON.stringify(want), `${msg}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const open = async (url, options = {}) => {
  const context = await browser.newContext({ viewport: DESKTOP, ...options });
  const page = await context.newPage();
  await page.goto(url);
  return page;
};
const state = (page) => page.evaluate(() => ({ mode: window.webdeck.mode, index: window.webdeck.index, body: document.body.className }));
const frameTop = (page, n) => page.evaluate((n) => Math.round(document.getElementById(`slide-${n}`).getBoundingClientRect().top), n);
// content the web form's entrance could be holding back; rows folded away in a long table are not counted
const hidden = (page, scope = "") => page.evaluate((scope) => [...document.querySelectorAll([".slide > :not(.notes)", ".slide li", ".slide tr:not(.wd-fold)", ".wd-bar", ".wd-chart polyline", ".wd-chart circle"].map((s) => `${scope} ${s}`).join(","))].filter((el) => {
  const cs = getComputedStyle(el);
  return cs.opacity < 0.99 || cs.display === "none" || cs.visibility === "hidden" || cs.transform.startsWith("matrix(1, 0, 0, 0,") || parseFloat(cs.strokeDashoffset) > 0;
}).length, scope);

const NUMBERS = [".wd-v", "h1", "h2", "h3", "p", "li", "td", ".wd-chart text"].map((s) => `.slide ${s}`).join(",");
// runs before the page's own scripts: compares every text with the source on each frame, and on each change between frames
function watchNumbers({ sel, written }) {
  const seen = (window.__numbers = { samples: 0, wrong: [] });
  const sample = () => {
    // while the page is still being parsed the last texts may be half there
    const texts = [...document.querySelectorAll(sel)].map((e) => e.textContent), until = document.readyState === "loading" ? texts.length - 3 : written.length;
    for (let i = 0; i < until; i++) if (texts[i] !== written[i]) seen.wrong.push([texts[i], written[i]]);
    seen.samples++;
  };
  new MutationObserver(sample).observe(document, { subtree: true, childList: true, characterData: true });
  (function frame() { sample(); requestAnimationFrame(frame); })();
  window.__read = () => window.webdeck.index === window.webdeck.total
    && (window.webdeck.mode === "present" || document.querySelectorAll(".slide:not(.wd-in)").length === 0);
}

try {
  for (const [label, viewport] of [["1280×800", DESKTOP], ["390×844", PHONE]]) {
    const page = await open(zh, { viewport });
    eq(await state(page), { mode: "web", index: 1, body: "wd-web" }, `default boot at ${label}`);
    await page.context().close();
  }
  ok("default boot mode is web on desktop and phone");

  for (const [url, want] of [[`${zh}?mode=present`, "present"], [pin("present"), "present"], [pin("read"), "read"], [`${pin("read")}?mode=present`, "present"]]) {
    const page = await open(url);
    eq((await state(page)).mode, want, `mode for ${url.split("/").pop()}`);
    await page.context().close();
  }
  ok("?mode= and the pinned meta beat the default, and the param beats the meta");

  const page = await open(zh);
  const total = await page.evaluate(() => window.webdeck.total);
  await page.evaluate(() => { window.__seen = []; window.addEventListener("webdeck:slidechange", (e) => window.__seen.push([e.detail.previous, e.detail.index])); });

  await page.evaluate(() => window.webdeck.go(3));
  eq([await frameTop(page, 3), (await state(page)).index, await page.evaluate(() => location.hash)], [0, 3, "#/3"], "webdeck.go(3) in web mode");
  eq(await page.evaluate(() => window.__seen), [[0, 2]], "slidechange after go(3)");
  ok("webdeck.go(3) scrolls to section 3 and fires one slidechange");

  eq(await page.locator(".wd-counter button").textContent(), "放映", "button label in web mode");
  await page.locator(".wd-counter button").click();
  eq(await state(page), { mode: "present", index: 3, body: "wd-present" }, "after the button in web mode");
  eq(await page.locator(".wd-counter").textContent(), `3 / ${total}返回网页`, "counter in present mode");
  await page.locator(".wd-counter button").click();
  eq(await state(page), { mode: "web", index: 3, body: "wd-web" }, "after the button in present mode");
  eq(await frameTop(page, 3), 0, "section 3 is back at the top");
  await page.keyboard.press("m");
  eq((await state(page)).mode, "present", "M key from web");
  await page.keyboard.press("m");
  eq(await state(page), { mode: "web", index: 3, body: "wd-web" }, "M key from present");
  ok("the button and M toggle web ⇄ present and return to the same section");

  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 100));
    window.__seen = [];
    for (const f of document.querySelectorAll(".wd-frame")) { window.scrollTo(0, f.offsetTop); await new Promise((r) => setTimeout(r, 100)); }
  });
  eq(await page.evaluate(() => window.__seen), Array.from({ length: total - 1 }, (_, i) => [i, i + 1]), "slidechange while scrolling down");
  eq(await page.evaluate(() => [window.webdeck.index, document.body.dataset.tone, document.querySelector(".wd-nav [aria-current]").textContent]), [total, "a", "各区域订单"], "state at the last section");
  ok(`scrolling fires webdeck:slidechange for each of the ${total} sections with the right index`);

  const table = page.locator(`#slide-${total} table`);
  const rowsShown = () => table.locator("tr").evaluateAll((rows) => rows.filter((r) => r.offsetParent !== null).length);
  eq(await rowsShown(), 11, "rows shown while folded (header + 10)");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(out, "table-folded.png") });
  eq(await page.locator(".wd-more").textContent(), "展开全部 14 行", "expand button label");
  await page.locator(".wd-more").click();
  eq([await rowsShown(), await page.locator(".wd-more").count()], [15, 0], "rows shown after expanding");
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(out, "table-expanded.png") });
  ok("a 14-row table folds to 10 rows and expands");

  const fresh = await open(zh);
  const bar = fresh.locator(".wd-bar").first();
  const barHeight = () => bar.evaluate((b) => b.getBoundingClientRect().height);
  eq(await barHeight(), 0, "bar height before its section is reached");
  await fresh.evaluate(() => window.webdeck.go(3));
  await fresh.waitForTimeout(1800);
  assert(await barHeight() > 50, "bar did not grow");
  eq(await hidden(fresh, "#slide-3"), 0, "hidden elements in section 3 after its entrance");
  assert(await hidden(fresh, "#slide-5") > 0, "section 5 has not been reached, so its entrance should not have run");
  const box = await bar.boundingBox();
  const name = await bar.locator("title").textContent();
  await fresh.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  eq([await fresh.locator(".wd-tip.wd-on").textContent(), await fresh.locator(".wd-tip").evaluate((t) => getComputedStyle(t).opacity > 0)], [name, true], "tooltip text");
  eq([await bar.locator("title").count(), await bar.getAttribute("aria-label")], [0, name], "hovered mark: <title> (the browser's own tooltip) and aria-label");
  await fresh.waitForTimeout(250);
  await fresh.screenshot({ path: join(out, "chart-tooltip.png") });
  await fresh.mouse.move(2, 2);
  eq([await fresh.locator(".wd-tip.wd-on").count(), await bar.locator("title").textContent(), await bar.getAttribute("aria-label")], [0, name, null], "mark after the pointer leaves");
  ok(`bars grow on entry; hovering shows the <title> text in the tip (${name}) without the browser's second tooltip`);

  await fresh.context().close();

  const source = await open(zh, { javaScriptEnabled: false });
  const written = await source.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => e.textContent), NUMBERS);
  await source.context().close();
  for (const [label, url, viewport] of [["web, desktop", zh, DESKTOP], ["web, phone", zh, PHONE], ["present", `${zh}?mode=present`, DESKTOP]]) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(watchNumbers, { sel: NUMBERS, written });
    const p = await context.newPage();
    await p.goto(url);
    for (let i = 0; i < 40 && !(await p.evaluate(() => window.__read())); i++) {
      if (label === "present") await p.keyboard.press("ArrowRight");
      else await p.evaluate(() => window.scrollBy(0, innerHeight * 0.8));
      await p.waitForTimeout(350);
    }
    assert(await p.evaluate(() => window.__read()), `${label}: did not reach the last section`);
    await p.waitForTimeout(1300);
    for (const mode of ["present", "web", "read"]) { await p.evaluate((m) => window.webdeck.setMode(m), mode); await p.waitForTimeout(100); }
    const { samples, wrong } = await p.evaluate(() => window.__numbers);
    eq(wrong, [], `${label}: text that was not its final value`);
    assert(samples > 100, `${label}: only ${samples} samples`);
    await context.close();
    ok(`${label}: all ${written.length} texts, every number among them, held their final value in ${samples} samples, from before the page was parsed to its last section`);
  }

  await page.emulateMedia({ media: "print" });
  eq(await page.evaluate(() => [...new Set([...document.querySelectorAll(".slide")].map((s) => { const r = s.getBoundingClientRect(); return `${r.width}×${r.height}`; }))]), ["1280×720"], "slide boxes under print media, from web mode");
  eq(await page.evaluate(() => [".wd-nav", ".wd-counter", ".wd-progress", ".wd-hint", ".wd-tip"].filter((s) => { const e = document.querySelector(s); return e && getComputedStyle(e).display !== "none"; })), [], "chrome shown in print");
  await page.context().close();
  const pdf = await open(zh);
  await pdf.evaluate(() => window.webdeck.setMode("read"));
  await pdf.emulateMedia({ media: "print" });
  eq(await pdf.evaluate(() => [...new Set([...document.querySelectorAll(".slide")].map((s) => { const r = s.getBoundingClientRect(); return `${r.width}×${r.height}`; }))]), ["1280×720"], "slide boxes under print media, after setMode(read) as the PDF route does");
  await pdf.context().close();
  ok("printing gives 1280×720 for every slide and no chrome, from web mode and from read mode");

  for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
    const calm = await open(zh, { viewport, reducedMotion: "reduce" });
    eq([(await state(calm)).mode, await hidden(calm)], ["web", 0], `hidden elements with reduced motion, ${label}`);
    await calm.context().close();
  }
  ok("with prefers-reduced-motion nothing is hidden");

  const noJs = await open(zh, { javaScriptEnabled: false });
  eq([await noJs.locator(".wd-frame, .wd-rv, .wd-fold").count(), await hidden(noJs), await noJs.locator(".slide tr").count()], [0, 0, 15], "without JS: runtime markup, hidden elements, table rows");
  await noJs.context().close();
  ok("with JS disabled all content is visible");

  const phone = await open(zh, { viewport: PHONE, deviceScaleFactor: 2 });
  await phone.evaluate(() => window.webdeck.go(3));
  await phone.waitForTimeout(1800);
  const chart = await phone.evaluate(() => {
    const svg = [...document.querySelectorAll("#slide-3 .wd-chart svg")].find((g) => g.getClientRects().length), fig = svg.parentElement;
    const smallest = Math.min(...[...svg.querySelectorAll("text")].map((t) => Number(t.getAttribute("font-size"))));
    return { textPx: smallest * svg.getBoundingClientRect().width / svg.viewBox.baseVal.width, hidden: fig.scrollWidth - fig.clientWidth, page: document.documentElement.scrollWidth - window.innerWidth };
  });
  assert(chart.textPx >= 10 && chart.hidden <= 0 && chart.page <= 0, `phone chart: ${JSON.stringify(chart)}`);
  await phone.screenshot({ path: join(out, "chart-phone.png") });
  await phone.context().close();
  ok(`on a phone the chart's smallest labels render at ${chart.textPx.toFixed(1)}px and the whole chart shows without scrolling`);

  const english = await open(en);
  eq([await english.locator(".wd-counter button").textContent(), await english.locator(".wd-nav").getAttribute("aria-label")], ["Present", "Sections"], "English strings for lang=en");
  await english.keyboard.press("m");
  eq(await english.locator(".wd-counter button").textContent(), "Back to page", "English back label");
  await english.context().close();
  ok("runtime strings follow <html lang>");
  // what the studio does after a rebuild: restore the place on webdeck:ready with html.wd-still, then take the class off
  const stillFile = join(out, "still.html");
  writeFileSync(stillFile, readFileSync(join(out, "report.html"), "utf8").replace("</head>", `<script>document.documentElement.classList.add("wd-still");window.__ready=0;addEventListener("webdeck:ready",function(){window.__ready++;window.webdeck.go(3)})</script></head>`));
  const still = await open(`file://${stillFile}`);
  await still.waitForTimeout(100);
  eq([await still.evaluate(() => window.__ready), (await state(still)).index, await frameTop(still, 3), await hidden(still, "#slide-3")], [1, 3, 0, 0], "ready count, index, section 3 top, hidden elements in section 3 right after boot");
  assert(await still.locator(".wd-bar").first().evaluate((b) => b.getBoundingClientRect().height) > 50, "bar is not at full height right after a still boot");
  assert(await hidden(still, "#slide-5") > 0, "a still boot revealed a section that was never in view");
  await still.evaluate(() => { document.documentElement.classList.remove("wd-still"); window.webdeck.go(5); });
  await still.waitForTimeout(200);
  assert(await hidden(still, "#slide-5") > 0, "motion did not come back after wd-still was removed");
  await still.context().close();
  ok("webdeck:ready fires once; with html.wd-still the restored section shows at once, later sections still animate");
  console.log(`screenshots: ${out}`);
} finally {
  await browser.close();
}
