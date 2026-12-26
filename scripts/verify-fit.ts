#!/usr/bin/env node
// What the runtime takes to fit on a slide, checked in a browser for every theme: a theme's footer starts below --wd-foot,
// where content must end; pictures and charts stay between the sides; and a slide that does not fit can be read to its
// last line when presented, with nothing in it on top of anything else. What it does on paper is in
// verify-fit-paper.ts. One page per theme, no fonts from the web, no screenshots: a few seconds in all.
//   CHROMIUM_PATH=/path/to/chrome npm run verify:fit -- [slug ...]
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "playwright-core";
import { buildDeck, type DeckData } from "../packages/deck/src/index.ts";
import { protectHtml } from "../apps/web/lib/slides/sharing.ts";
import { exported, inFrame, unclicked, PAPER, paper } from "./verify-fit-paper.ts";

const root = new URL("..", import.meta.url);
const { chromium } = createRequire(new URL("apps/web/package.json", root))("playwright-core") as typeof import("playwright-core");
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const all: string[] = JSON.parse(read("themes/index.json")).themes.map((t: { slug: string }) => t.slug);
const slugs = process.argv.length > 2 ? process.argv.slice(2) : all;

const values = Object.fromEntries([1, 2, 3, 4].map((i) => [`v${i}`, { key: `v${i}`, label: "x", value: i * 900, source: null, edited: null }]));
const data = { values, charts: { bar: { key: "bar", type: "bar", title: "Orders", categories: ["Q1", "Q2", "Q3", "Q4"], series: [{ name: "2026", valueKeys: ["v1", "v2", "v3", "v4"] }] } } } as unknown as DeckData;
const picture = (w: number, h: number) => `<img src="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"/>`)}">`;
const code = "```\nconst quote = await fetch('https://api.example.com/v2/quotes?series=HX-200&currency=USD&incoterm=FOB&port=Ningbo&quantity=5000&finish=anodised&expires=2027');\n```";
const split = (left: string) => `<!-- .class: split -->\n\n## Title\n\n### A\n\n${left}\n\n### B\n\n- one`;
const LAYOUTS = { plain: "## Title", center: "<!-- .class: center -->\n\n## Title", split: split("- one") };
const MEDIA = [picture(2400, 400), picture(3000, 3000), "{{chart:bar}}"].flatMap((m) => [`## Title\n\n${m}`, `<!-- .class: center -->\n\n## Title\n\n${m}`, split(m)]);
const rows = Array.from({ length: 14 }, (_, i) => `| HX-${200 + i} | Anodised aluminium, colour matched to the sample of the customer, packed in cartons of fifty on export pallets, with a certificate of origin and a report of the inspection for every batch | US$${i}.20 | ${i + 1}00 pcs |`).join("\n");
const SLIDES = [...Object.values(LAYOUTS), ...MEDIA, split(`${picture(2400, 200)}\n\n${code}`), `## Title\n\n| Model | Description | Price | MOQ |\n| --- | --- | --- | --- |\n${rows}`];
const TABLE = SLIDES.length, WIDE = TABLE - 1;
const points = (n: number) => Array.from({ length: n }, (_, i) => `- Point ${i + 1}: every order is inspected before it leaves the factory`).join("\n");
const COLUMNS = [[14, 2], [2, 14], [14, 14]].flatMap(([a, b]) => ["Terms", "What is agreed for the three series, with the prices and the lead times that belong to each of them"].map((title) => `<!-- .class: split -->\n\n## ${title}\n\n### A\n\n${points(a)}\n\n### B\n\n${points(b)}`));
SLIDES.push(...COLUMNS);

/** What is wrong in the deck on `page`, measured there. */
const look = (page: Page) => page.evaluate(({ layouts, media, WIDE, TABLE }) => {
  const deck = (window as unknown as { webdeck: { unfit(): { slide: number; below: { text?: string } | null; wide: string | null }[] } }).webdeck, wrong: string[] = [];
  const slides = [...document.querySelectorAll<HTMLElement>(".slide")];
  const foot = 720 - (parseFloat(getComputedStyle(slides[0]).getPropertyValue("--wd-foot")) || 46);
  layouts.forEach((name, i) => ["::before", "::after"].forEach((side) => {
    const css = getComputedStyle(slides[i], side), top = parseFloat(css.top);
    if (css.content !== "none" && css.display !== "none" && css.position === "absolute" && top > 360 && top < foot) wrong.push(`${name}: the footer (${side}) starts at ${Math.round(top)}, above ${foot}. Set --wd-foot in the theme to at least ${Math.ceil(720 - top)}px`);
  }));
  const counter = document.querySelector(".wd-counter")!.getBoundingClientRect().top;
  if (counter < foot) wrong.push(`the page number starts at ${counter}, above ${foot}`);
  const from = layouts.length;
  for (let i = from; i < from + media; i++) {
    const s = slides[i].getBoundingClientRect(), seen = [...slides[i].querySelectorAll("img,svg")].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
    if (!seen.length) wrong.push(`slide ${i + 1}: no picture was drawn`);
    if (seen.some((r) => r.left < s.left - 1 || r.right > s.right + 1)) wrong.push(`slide ${i + 1}: a picture or chart passes the sides`);
  }
  const unfit = deck.unfit(), of = (n: number) => unfit.find((u) => u.slide === n);
  if (unfit.some((u) => u.slide <= from)) wrong.push("a slide with a title alone is said not to fit");
  if (slides[WIDE - 1].querySelector("pre")!.getBoundingClientRect().right > slides[WIDE - 1].getBoundingClientRect().right + 1 && !of(WIDE)?.wide?.startsWith("const quote")) wrong.push("code too wide for its column is not reported");
  if (!of(TABLE)?.below?.text?.startsWith("HX-2")) wrong.push("a table of 14 rows is not reported with the row it goes on from");
  // the line itself: text that ends just above the foot fits, text that ends just below it does not
  const s = slides[0], p = s.appendChild(document.createElement("p")), range = document.createRange();
  p.textContent = "HX"; p.style.cssText = "position:relative;margin:0";
  range.selectNodeContents(p);
  for (const [end, fits] of [[foot - 2, true], [foot + 6, false]] as const) {
    p.style.top = "0";
    p.style.top = `${end - (range.getBoundingClientRect().bottom - s.getBoundingClientRect().top)}px`;
    if (fits === deck.unfit().some((u) => u.slide === 1)) wrong.push(`text that ends at ${end} is said ${fits ? "not " : ""}to fit; the foot is at ${foot}`);
  }
  p.remove();
  return wrong;
}, { layouts: Object.keys(LAYOUTS), media: MEDIA.length, WIDE, TABLE });

/** Text on top of other text in a slide that scrolls. The letters are lower than their boxes, which overlap between the lines of a title. */
const covered = (page: Page, columns: number) => page.evaluate((columns) => {
  const long = [...document.querySelectorAll<HTMLElement>(".slide.wd-long")], all = [...document.querySelectorAll(".slide")], wrong: string[] = [];
  if (long.filter((s) => s.matches(".split")).length < columns) wrong.push("columns that are too long do not scroll");
  for (const s of long) {
    const lines: { block: Element; text: string; r: DOMRect }[] = [], walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT), range = document.createRange();
    for (let n: Node | null; (n = walk.nextNode()); ) {
      const block = n.parentElement!.closest("li,p,h1,h2,h3,h4,h5,h6,td,th,pre,figcaption");
      if (!block || !n.textContent!.trim() || block.closest(".notes,svg")) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 1) lines.push({ block, text: n.textContent!.trim().slice(0, 20), r: new DOMRect(r.x + 1, r.y + r.height * 0.2, r.width - 2, r.height * 0.6) });
    }
    const hit = lines.flatMap((a, i) => lines.slice(i + 1).filter((b) => a.block !== b.block && a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom).map((b) => `"${a.text}" and "${b.text}"`))[0];
    if (hit) wrong.push(`presenting: on slide ${all.indexOf(s) + 1}, ${hit} are on top of each other`);
  }
  return wrong;
}, columns);

/** Turns through the long table as a presenter does; every row must have been whole on the screen, and the last one clear of the buttons. */
async function present(page: Page, where = "presenting") {
  const wrong: string[] = [], seen = new Set<number>();
  const now = () => page.evaluate(() => {
    const s = document.querySelector(".slide.wd-active")!, box = s.getBoundingClientRect();
    const over = [...document.querySelectorAll(".wd-counter, .wd-below.wd-on")].map((e) => e.getBoundingClientRect()).filter((r) => r.height).map((r) => r.top).concat(innerHeight);
    return [...s.querySelectorAll("tr")].flatMap((r, i) => { const b = r.getBoundingClientRect(); return b.top >= box.top - 1 && Math.max(...[...r.querySelectorAll("td")].map((c) => { const t = document.createRange(); t.selectNodeContents(c); return t.getBoundingClientRect().bottom; })) <= Math.min(...over) + 1 ? [i] : []; });
  });
  await page.evaluate((n) => (window as unknown as { webdeck: { go(n: number): void } }).webdeck.go(n), TABLE);
  const top = () => page.evaluate(() => document.querySelector(".slide.wd-active")!.scrollTop);
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  // more than one turn: the one that comes just as the runtime measures again is lost
  for (let i = 0; i < 3 && !(await top()); i++) {
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(() => document.querySelector(".slide.wd-active")!.scrollTop > 0, null, { timeout: 1000 }).catch(() => {});
  }
  if (!(await top())) wrong.push(`${where}: the wheel does not scroll a long slide`);
  for (let i = 0; i < 8 && (await top()) > 0; i++) await page.keyboard.press("PageUp");
  if (await top()) wrong.push(`${where}: the way back does not end at the top`);
  for (let i = 0; i < 8; i++) { (await now()).forEach((r) => seen.add(r)); await page.keyboard.press("PageDown"); }
  for (let r = 1; r <= 14; r++) if (!seen.has(r)) wrong.push(`${where}: row ${r} of the long table is never whole on the screen`);
  return wrong;
}

/** The studio shows a slide small and without its page number. It must not end in an empty screen, or say "more below" there. */
async function inStudio(page: Page) {
  const wrong: string[] = [];
  await page.addStyleTag({ content: ".wd-counter{display:none!important}" });
  for (const [name, width, height] of [["desktop", 760, 427], ["phone", 324, 182]] as const) {
    const where = `in the studio's slide view, ${name}`;
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(100);
    wrong.push(...(await present(page, where)));
    await page.evaluate((n) => { (window as unknown as { webdeck: { go(n: number): void } }).webdeck.go(n); document.querySelector(".slide.wd-active")!.scrollTop = 1e5; }, TABLE);
    await page.waitForTimeout(100);
    const end = await page.evaluate(() => ({ last: Math.max(...[...document.querySelectorAll(".slide.wd-active td")].map((e) => e.getBoundingClientRect().bottom)) / innerHeight, below: !!document.querySelector(".wd-below.wd-on") }));
    if (end.last > 1.005 || end.last < 0.7) wrong.push(`${where}: at the end, the last row of the long table ends at ${Math.round(end.last * 100)}% of the screen`);
    if (end.below) wrong.push(`${where}: at the end, more is said to be below`);
  }
  return wrong;
}

// straight from themes/, so an edit there needs no other step; light is the runtime's own look
const deckOf = (md: string, slug: string) => {
  const file = `themes/${slug}/theme.css`, css = existsSync(new URL(file, root)) ? read(file) : "";
  return buildDeck(md, { for: "readers", meta: { theme: slug, lang: "en", title: "fit" }, data, themeCss: () => css }).html;
};
// the export starts a browser of its own, and has to be told where it is: GitHub installs only the small one, whose path Playwright does not name
const server = await chromium.launchServer({ executablePath: process.env.CHROMIUM_PATH || undefined });
process.env.CHROMIUM_PATH ||= server.process().spawnfile;
const browser = await chromium.connect(server.wsEndpoint());
const problems: string[] = [], started = Date.now();
const rest = [
  { name: "public page", run: () => inFrame(browser, (md) => deckOf(md, "light")) },
  { name: "public page", run: () => unclicked((md) => deckOf(md, "light")) },
  { name: "export", run: () => exported(protectHtml(deckOf(PAPER, "signal"), { viewOnly: false, watermark: { name: "Ann Lin", date: "2031-05-06" } })) },
];
const queue = [...slugs];
await Promise.all([0, 1].map(async () => {
  for (let part; (part = rest.shift()); ) problems.push(...(await part.run()).map((p) => `${part!.name}: ${p}`));
  for (let slug; (slug = queue.shift()); ) {
    let html = deckOf(SLIDES.join("\n\n---\n\n"), slug);
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.route(/^https?:/, (r) => (r.request().url().startsWith("http://deck/") ? r.fulfill({ contentType: "text/html; charset=utf-8", body: html }) : r.abort()));
    // tsx names the functions it compiles with a helper that a page does not have
    await page.addInitScript("window.__name = (f) => f");
    await page.goto("http://deck/?mode=present");
    const wrong = [...(await look(page)), ...(await covered(page, COLUMNS.length)), ...(await present(page)), ...(await inStudio(page))];
    await page.setViewportSize({ width: 1280, height: 720 });
    html = deckOf(PAPER, slug);
    await page.goto("http://deck/");
    wrong.push(...(await paper(page)));
    problems.push(...wrong.map((p) => `${slug}: ${p}`));
    await page.close();
  }
}));
await server.close();
if (problems.length) { console.error(problems.map((p) => `✗ ${p}`).join("\n")); process.exit(1); }
console.log(`✓ ${slugs.length} themes: footers, pictures and long slides are where they should be, on paper too (${((Date.now() - started) / 1000).toFixed(1)} s)`);
