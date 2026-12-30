#!/usr/bin/env node
// What the runtime takes to fit on a slide, checked in a browser for every theme: a theme's footer starts below --wd-foot,
// where content must end; pictures and charts stay between the sides, and as wide beside a long line of code or a long address as without it;
// a long line of code goes on on the next line, and only what is still cut off at the sides is said to be too wide; and a slide that does not fit can be read to its last line when presented, from its first one, with nothing in it on top of anything else.
// Every kind of text, and every colour of a chart, stands out from what is behind it, and the colours of a chart from each other.
// What it does on paper is in verify-fit-paper.ts, and what a free page does there in verify-fit-free.ts. One page per theme, no fonts from the web, no screenshots: a few seconds in all.
//   CHROMIUM_PATH=/path/to/chrome npm run verify:fit -- [slug ...]
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "playwright-core";
import { buildDeck, getTheme, type DeckData } from "../packages/deck/src/index.ts";
import { protectHtml } from "../apps/web/lib/slides/sharing.ts";
import { exported, inColour, inFrame, unclicked, offline, PAPER, paper, withoutFonts } from "./verify-fit-paper.ts";
import { freePages } from "./verify-fit-free.ts";
import { knownInChart } from "./verify-fit-known.ts";

const root = new URL("..", import.meta.url);
const { chromium } = createRequire(new URL("apps/web/package.json", root))("playwright-core") as typeof import("playwright-core");
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const all: string[] = JSON.parse(read("themes/index.json")).themes.map((t: { slug: string }) => t.slug);
const slugs = process.argv.length > 2 ? process.argv.slice(2) : all;

const values = Object.fromEntries([1, 2, 3, 4].map((i) => [`v${i}`, { key: `v${i}`, label: "x", value: i * 900, source: null, edited: null }]));
const chart = (key: string, type: string) => ({ key, type, title: "Orders", categories: ["Q1", "Q2", "Q3", "Q4"], series: [{ name: "2026", valueKeys: ["v1", "v2", "v3", "v4"] }] });
const data = { values, charts: { bar: chart("bar", "bar"), table: chart("table", "table"),
  ...Object.fromEntries(["bar", "line"].map((type) => [`${type}4`, { key: `${type}4`, type, title: "Four", categories: ["Q1", "Q2"], series: [1, 2, 3, 4].map((i) => ({ name: `S${i}`, valueKeys: [`v${i}`, `v${5 - i}`] })) }])) } } as unknown as DeckData;
const picture = (w: number, h: number) => `<img src="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"/>`)}">`;
const code = "```\nconst quote = await fetch('https://api.example.com/v2/quotes?series=HX-200&currency=USD&incoterm=FOB&port=Ningbo&quantity=5000&finish=anodised&expires=2027');\n```";
const split = (left: string, right = "- one") => `<!-- .class: split -->\n\n## Title\n\n### A\n\n${left}\n\n### B\n\n${right}`;
const LAYOUTS = { plain: "## Title", center: "<!-- .class: center -->\n\n## Title", split: split("- one") };
const MEDIA = [picture(2400, 400), picture(3000, 3000), "{{chart:bar}}"].flatMap((m) => [`## Title\n\n${m}`, `<!-- .class: center -->\n\n## Title\n\n${m}`, split(m)]);
const rows = Array.from({ length: 14 }, (_, i) => `| HX-${200 + i} | Anodised aluminium, colour matched to the sample of the customer, packed in cartons of fifty on export pallets, with a certificate of origin and a report of the inspection for every batch | US$${i}.20 | ${i + 1}00 pcs |`).join("\n");
const word = "HX_200_ANODISED_ALUMINIUM_IN_EXPORT_CARTONS_OF_FIFTY_PIECES";
const SLIDES = [...Object.values(LAYOUTS), ...MEDIA, split(`| ${word} | ${word} | ${word} |\n| --- | --- | --- |\n| 1 | 2 | 3 |`, "- Everything is inspected"), `## Title\n\n| Model | Description | Price | MOQ |\n| --- | --- | --- | --- |\n${rows}`];
const TABLE = SLIDES.length, WIDE = TABLE - 1;
const points = (n: number) => Array.from({ length: n }, (_, i) => `- Point ${i + 1}: every order is inspected before it leaves the factory`).join("\n");
const COLUMNS = [[14, 2], [2, 14], [14, 14]].flatMap(([a, b]) => ["Terms", "What is agreed for the three series, with the prices and the lead times that belong to each of them"].map((title) => `<!-- .class: split -->\n\n## ${title}\n\n### A\n\n${points(a)}\n\n### B\n\n${points(b)}`));
SLIDES.push(...COLUMNS);
const word4 = `| ${[1, 2, 3, 4].map((i) => word + i).join(" | ")} |\n| --- | --- | --- | --- |\n| 1 | 2 | 3 | 4 |`, address = `https://www.example.com/${"catalogue_2027_".repeat(9)}`;
// every row is cut off at the side, its head first, and one of them is why
const oneLong = `| Model | Drawing | Price |\n| --- | --- | --- |\n| HX-200 | On request | US$1.20 |\n| HX-250 | ${address} | US$1.68 |\n| HX-300 | On request | US$2.10 |`;
// outside a table the first one is named, also when there is a longer one below it
const twoLong = `${address}\n\nSee ${address}2027`;
/** Still cut off at the sides, and said to be: by the name of what is too long. */
const NAMED: [string, string][] = [[word4, "HX_200"], [twoLong, "https"], [oneLong, "HX-250"]];
const CUT = NAMED.flatMap(([m]) => [`## Title\n\n${m}`, `<!-- .class: center -->\n\n## Title\n\n${m}`]), CUT_AT = SLIDES.push(...CUT) - CUT.length;
/** A chart, drawn and as a table: on a normal slide, a centred one and a cover. */
const CHARTS = ["", "<!-- .class: center -->\n\n", "<!-- .class: cover -->\n\n"].map((c) => `${c}## Title\n\n{{chart:bar}}\n\n{{chart:table}}`), CHARTS_AT = SLIDES.push(...CHARTS) - CHARTS.length;
/** A picture and a chart with a long line of code or long words, in one column and in two, and the slides that have each of them alone. */
const DRAWN = [picture(2400, 400), "{{chart:bar}}"], BOTH = DRAWN.join("\n\n"), ALONE = DRAWN.map((m) => SLIDES.indexOf(split(m)));
const url = "https://www.example.com/catalogue_2027/anodised_aluminium_HX200/specification_sheet_final_version_for_export.pdf";
const WORDS = [url, `- ${word}`, `[${word}](https://example.com/a)`, `Use \`${word}\``, "orders_department_for_anodised_aluminium@international_trading_company.example.com"].join("\n\n");
// beside a table only code breaks
SLIDES.push(split("| Model | Price |\n| --- | --- |\n| HX-200 | US$1.20 |", `\`\`\`\n${url}\n\`\`\``));
const BESIDE = [split(`${BOTH}\n\n${code}`), split(BOTH, code), split(code, BOTH), split(`${BOTH}\n\n${url}`), split(BOTH, WORDS).replace("### B", `### ${word}`)], BESIDE_AT = SLIDES.push(...BESIDE) - BESIDE.length;
/** A long line of code without columns, with an indent. */
const long = ["```", "const quote = {", `    url: "${url}?series=HX-200&currency=USD&incoterm=FOB&port=Ningbo",`, "};", "```"], within = (before: string) => long.map((l) => before + l).join("\n");
SLIDES.push(`## Title\n\n${within("")}\n\n- one`, `## Title\n\n- Point\n\n${within("  ")}`, `<!-- .class: center -->\n\n## Title\n\n${within("")}\n\nText`, `<!-- .class: center -->\n\n## Title\n\n> Said\n>\n${within("> ")}`, `<!-- .class: cover -->\n\n# Title\n\n${within("")}`);
// centred, or at the bottom: with a little too much on them, their first line is above the top edge while the last one still fits.
// Each theme has its own height for that, so there are a few. The last one fits once it starts at its top: the room below it is no line.
const lines = (n: number, before: string) => ["```", ...Array.from({ length: n }, (_, i) => `line ${i + 1}`), "```"].map((l) => before + l).join("\n");
const quote = (n: number) => `> Said\n>\n${lines(n, "> ")}`, item = (n: number) => `- Point\n\n${lines(n, "  ")}`;
const CENTRED = [["center", quote(9)], ["center", `${picture(900, 360)}\n\n${lines(5, "")}`], ["center", item(14)], ["cover", item(10)], ["cover", item(12)], ["cover", item(14)], ["cover", quote(8)], ["cover", `${picture(900, 360)}\n\n${quote(6)}`], ["center", `${points(6)}\n\n{{chart:bar}}`],
  ["cover", `<div style="margin-bottom:380px"><p>${"Every order is inspected.<br>".repeat(5)}</p></div>`]].map(([name, body]) => `<!-- .class: ${name} -->\n\n${name === "cover" ? "#" : "##"} Terms\n\n${body}`);
SLIDES.push(...CENTRED);

/** What is wrong in the deck on `page`, measured there. */
const look = (page: Page) => page.evaluate(({ layouts, media, WIDE, TABLE, cut, charts }) => {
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
  if (!of(WIDE)?.wide?.startsWith("HX_200")) wrong.push("a table too wide for its column is not reported");
  for (const { n, name } of cut) {
    const said = of(n)?.wide;
    if (!said) wrong.push(`slide ${n} is cut off at the sides, and not said to be too wide`);
    else if (!said.startsWith(name)) wrong.push(`slide ${n} is too wide because of "${name}…", and "${said}" is named`);
  }
  const wide = charts.map((n) => [...slides[n - 1].querySelectorAll<HTMLElement>(".wd-chart")].map((c) => c.offsetWidth));
  wide.slice(1).forEach((w, i) => { if (w.some((x, k) => x < wide[0][k] - 1)) wrong.push(`${["a centred slide", "a cover"][i]}: its charts are ${w} wide, and ${wide[0]} on a normal slide`); });
  const see = document.createElement("canvas").getContext("2d")!, light = (...colours: string[]) => {
    see.fillStyle = "#fff"; see.fillRect(0, 0, 1, 1);
    for (const c of colours) { see.fillStyle = c; see.fillRect(0, 0, 1, 1); }
    const [r, g, b] = [...see.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  };
  for (const e of slides[charts[1] - 1].querySelectorAll(".wd-chart figcaption, .wd-chart th, .wd-chart td")) {
    const behind: string[] = []; for (let x: Element | null = e; x; x = x.parentElement) behind.unshift(getComputedStyle(x).backgroundColor);
    const [a, b] = [light(...behind), light(...behind, getComputedStyle(e).color)], times = Math.max(a, b) / Math.min(a, b);
    if (times < 3) wrong.push(`a centred slide: "${e.textContent}" (${e.tagName}) of a chart has a contrast of ${times.toFixed(2)}`);
  }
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
  // what its author put above the top edge does not move a centred slide, and one that gets shorter again is in the middle again
  const c = slides[1], title = () => Math.round(c.querySelector("h2")!.getBoundingClientRect().top), at = title();
  c.appendChild(p).style.cssText = "position:absolute;top:-10px;margin:0"; deck.unfit();
  if (title() !== at) wrong.push("a text placed above the top edge moves a centred slide");
  p.style.cssText = "height:900px;flex-shrink:0;margin:0"; deck.unfit();
  if (title() === at) wrong.push("a centred slide with too much on it stays in the middle");
  p.remove(); deck.unfit();
  if (title() !== at) wrong.push("a centred slide that had too much on it does not go back to the middle");
  return wrong;
}, { layouts: Object.keys(LAYOUTS), media: MEDIA.length, WIDE, TABLE, cut: CUT.map((_, i) => ({ n: CUT_AT + i + 1, name: NAMED[i >> 1][1] })), charts: CHARTS.map((_, i) => CHARTS_AT + i + 1) });

/** A long line of code or a long word in a column takes nothing from the picture or the chart, and stands in its column. No other word is cut. Code can be read to its end on every slide. */
async function beside(page: Page) {
  const wrong: string[] = [];
  for (const [form, media, width] of [["present", null, 1280], ["web", null, 1280], ["read", "print", 1280], ["web", null, 390]] as const) {
    await page.emulateMedia({ media });
    await page.setViewportSize({ width, height: 720 });
    const found = await page.evaluate(({ form, phone, alone, from, to }) => {
      const { webdeck } = window as unknown as { webdeck: { setMode(m: string): void; unfit(): { slide: number; wide: string | null }[] } }, wrong: string[] = [];
      webdeck.setMode(form);
      const slides = [...document.querySelectorAll<HTMLElement>(".slide")], drawn = (s: HTMLElement) => [...s.querySelectorAll("img,svg")].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
      const range = document.createRange(), texts = (s: HTMLElement) => { const out: Text[] = [], walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT); for (let n; (n = walk.nextNode() as Text | null); ) if (n.data.trim() && !n.parentElement!.closest("svg,pre,.notes")) out.push(n); return out; };
      const lines = (s: HTMLElement) => texts(s).flatMap((n) => { range.selectNodeContents(n); return [...range.getClientRects()].map((r) => ({ e: n.parentElement!, r })); });
      slides.forEach((s, i) => { for (const n of s.matches(".split") ? texts(s) : []) for (const m of n.data.matchAll(/(?<!\S)[A-Za-z]{2,14}(?!\S)/g)) { range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length); if (range.getClientRects().length > 1) wrong.push(`slide ${i + 1}: the word "${m[0]}" is cut`); } });
      slides.slice(from, to).forEach((s, i) => {
        const says = (what: string) => wrong.push(`slide ${from + i + 1}, a long ${pre ? "line of code" : "word"}: ${what}`), pre = s.querySelector("pre"), page = s.getBoundingClientRect();
        alone.forEach((plain, k) => {
          const name = ["picture", "chart"][k], is = drawn(s)[k], was = drawn(slides[plain])[0].width;
          if (is.width < was - 2) says(`the ${name} is ${Math.round(is.width)} wide, and ${Math.round(was)} alone`);
          if (is.right > page.right + 1) says(`the ${name} passes the side`);
        });
        const past = lines(s).find(({ e, r }) => r.right > Math.min(e.closest(".col")?.getBoundingClientRect().right ?? page.right, page.right) + 1);
        if (past) says(`"${past.e.textContent!.slice(0, 20)}" leaves its column`);
      });
      slides.forEach((s, i) => s.querySelectorAll<HTMLElement>("pre").forEach((pre) => {
        const text = pre.textContent!.trimEnd(); if (!/.{80}/.test(text)) return;
        const says = (what: string) => wrong.push(`slide ${i + 1}, a long line of code: ${what}`), box = pre.getBoundingClientRect(), col = (pre.closest(".col") ?? s).getBoundingClientRect();
        if (box.left < col.left - 1 || box.right > col.right + 1 || col.right > s.getBoundingClientRect().right + 1) says("the code leaves its column or the slide");
        const hidden = pre.scrollWidth - pre.clientWidth;
        if (phone ? hidden < 1 : hidden > 1) says(phone ? "on a phone it does not scroll in its box" : `${hidden} pixels of it are hidden`);
        getSelection()!.selectAllChildren(pre);
        if (form !== "present" && getSelection()!.toString().trim() !== text) says("copied, it is not what was written");
        const at = (n: number) => { range.setStart(pre.querySelector("code")!.firstChild!, n); range.setEnd(range.startContainer, n + 1); return range.getBoundingClientRect().left; }, indent = text.indexOf("    url");
        if (indent >= 0 && getComputedStyle(pre).textAlign !== "center" && at(indent + 4) - at(text.lastIndexOf("}")) < 3.5 * (at(indent + 1) - at(indent) || 9)) says("its indent is lost");
        if (indent >= 0 && getComputedStyle(pre).textAlign !== "center" && Math.abs(at(0) - at(text.lastIndexOf("}"))) > 1) says("its first line does not begin where the others do");
      }));
      if (form === "present") webdeck.unfit().filter((u) => u.slide >= from && u.wide).forEach((u) => wrong.push(`slide ${u.slide} is said to be too wide`));
      return wrong;
    }, { form, phone: width < 760, alone: ALONE, from: BESIDE_AT, to: BESIDE_AT + BESIDE.length });
    wrong.push(...found.map((w) => `${media ?? form} at ${width}: ${w}`));
  }
  await page.emulateMedia({ media: null });
  await page.setViewportSize({ width: 1280, height: 720 });
  return wrong;
}

/** Text on top of other text in a slide that scrolls. The letters are lower than their boxes, which overlap between the lines of a title. */
const covered = (page: Page) => page.evaluate(({ from, columns }) => {
  const long = [...document.querySelectorAll<HTMLElement>(".slide.wd-long")], all = [...document.querySelectorAll(".slide")], wrong: string[] = [];
  if (all.slice(from, from + columns).some((s) => !s.matches(".wd-long"))) wrong.push("columns that are too long do not scroll");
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
}, { from: TABLE, columns: COLUMNS.length });

/** Centred slides and covers: from the first line to the last one all can be reached, and the slide scrolls, and is said not to fit, only when it must. */
const centred = (page: Page, where = "presenting") => page.evaluate(({ from, where }) => {
  const unfit = (window as unknown as { webdeck: { unfit(): { slide: number; below: { what: string; text?: string } | null }[] } }).webdeck.unfit(), wrong: string[] = [];
  [...document.querySelectorAll<HTMLElement>(".slide")].slice(from).forEach((s, i) => {
    const n = from + i + 1, box = s.getBoundingClientRect(), scale = box.width / 1280, long = s.matches(".wd-long"), said = unfit.find((u) => u.slide === n)?.below;
    const foot = 720 - (parseFloat(getComputedStyle(s).getPropertyValue("--wd-foot")) || 46), range = document.createRange(), walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT);
    let top = 0, low = 0;
    for (let t: Node | null; (t = walk.nextNode()); ) {
      if (!t.textContent!.trim() || t.parentElement!.closest(".notes")) continue;
      range.selectNodeContents(t);
      for (const r of range.getClientRects()) { top = Math.min(top, (r.top - box.top) / scale + s.scrollTop); low = Math.max(low, (r.bottom - box.top) / scale + s.scrollTop); }
    }
    if (top < -1) wrong.push(`${where}: slide ${n} begins ${Math.round(-top)}px above the top edge, where nobody can scroll to`);
    if (low > (long ? s.scrollHeight : foot) + 1) wrong.push(`${where}: the last line of slide ${n} cannot be reached`);
    if (long && low <= foot) wrong.push(`${where}: slide ${n} scrolls, though it fits`);
    if (long !== !!said) wrong.push(`${where}: slide ${n} ${long ? "scrolls, but is not said not to fit" : "is said not to fit, but does not scroll"}`);
    if (said?.what === "line" && !said.text) wrong.push(`${where}: slide ${n} is said not to fit without the line it goes on from`);
  });
  return wrong;
}, { from: SLIDES.length - CENTRED.length, where });

/** In a large window the scrolling page has room for them in the middle, and asking what fits on a slide moves nothing there. Printed from it, they do begin at their top. */
async function scrolling(page: Page) {
  const from = SLIDES.length - CENTRED.length, wrong: string[] = [];
  const tops = () => page.evaluate((from) => [...document.querySelectorAll<HTMLElement>(".slide")].slice(from).map((s) => Math.round(s.querySelector("h1,h2")!.getBoundingClientRect().top - s.getBoundingClientRect().top)), from);
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.evaluate(() => { const deck = (window as unknown as { webdeck: { setMode(m: string): void } }).webdeck; document.querySelectorAll(".wd-top").forEach((s) => s.classList.remove("wd-top")); deck.setMode("web"); });
  const was = await tops();
  await page.evaluate(() => (window as unknown as { webdeck: { unfit(): unknown } }).webdeck.unfit());
  (await tops()).forEach((top, i) => { if (top !== was[i]) wrong.push(`web page: the title of slide ${from + i + 1} goes from ${was[i]} to ${top} when something asks what fits on a slide`); });
  await page.emulateMedia({ media: "print" });
  const last = (await tops()).at(-1)!;
  if (last < -1) wrong.push(`printed from the web page, slide ${SLIDES.length} begins ${-last}px above the paper`);
  await page.emulateMedia({ media: null });
  return wrong;
}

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
    wrong.push(...(await centred(page, where)));
    await page.evaluate((n) => { (window as unknown as { webdeck: { go(n: number): void } }).webdeck.go(n); document.querySelector(".slide.wd-active")!.scrollTop = 1e5; }, TABLE);
    await page.waitForTimeout(100);
    const end = await page.evaluate(() => ({ last: Math.max(...[...document.querySelectorAll(".slide.wd-active td")].map((e) => e.getBoundingClientRect().bottom)) / innerHeight, below: !!document.querySelector(".wd-below.wd-on") }));
    if (end.last > 1.005 || end.last < 0.7) wrong.push(`${where}: at the end, the last row of the long table ends at ${Math.round(end.last * 100)}% of the screen`);
    if (end.below) wrong.push(`${where}: at the end, more is said to be below`);
  }
  return wrong;
}

/** Every kind of text on every kind of slide. Text that is for its author, not for a reader, is there too: it is seen in the studio. */
const SAID = 'Text with `code`, **bold**, *stressed*, [a link](https://example.com) <span class="wd-src">Source</span> <span class="wd-todo">Open</span>';
const TEXT = ["", "center", "cover"].flatMap((name) => [`${name === "cover" ? "#" : "##"} Title\n\n### Heading\n\n${SAID}\n\n- ${SAID}\n\n1. ${SAID}`, `## Title\n\n> ${SAID}\n\nWho said it\n\n${lines(2, "")}`, `## Title\n\n{{chart:bar}}\n\n{{chart:table}}\n\n| Head | Two |\n| --- | --- |\n| ${SAID} | cell |`, `## Title\n\n{{chart:bar4}}\n\n{{chart:line4}}`]
  .map((body) => (name ? `<!-- .class: ${name} -->\n\n${body}` : body)));
TEXT.push(split(`${SAID}\n\n- ${SAID}\n\n{{chart:bar}}\n\n${lines(2, "")}`, `> ${SAID}\n\n{{chart:table}}\n\n| Head | Two |\n| --- | --- |\n| ${SAID} | cell |`));
TEXT.push(split("{{chart:bar4}}", "{{chart:line4}}"));
/** What a customer's colour is on: covers, and the links of every other kind of slide. */
const BRANDED = TEXT.filter((md) => md.includes("class: cover") || md.includes("### Heading") || md.includes(SAID) && md.includes("class: split"));
/** Colours a customer may have: light ones, some in between on either side of where the text of a cover turns dark, and dark ones. */
const BRANDS = ["#ffffff", "#fbfaf6", "#f5d76e", "#f97316", "#ff5a1f", "#3b82f6", "#1677ff", "#e8590c", "#c92a2a", "#5b1a2e", "#000000"];

/** The least distance between two colours of a chart: five times what one just sees. */
const APART = 0.1;

/** The least contrast of each kind of text, below `least`. A gradient counts with each of its colours, whichever is worst for the text; a picture cannot be
 * measured, and is said. Not here: a large quotation mark, and the axis of a chart.
 * Also of each of the four colours of a chart, on its bars, lines, points and in its legend; and how far any two of them are apart, below `apart`: that is
 * their distance in OKLab with the stray light of a screen on both, the 5 % that contrast counts with too. Without it two colours near black count as far
 * apart, and nobody can tell them apart. 0.02 is a difference one just sees. */
const faint = (page: Page, form: "present" | "web", least: number, apart: number) => page.evaluate(({ form, least, apart }) => {
  (window as unknown as { webdeck: { setMode(m: string): void } }).webdeck.setMode(form);
  if (form === "web") for (const f of document.querySelectorAll(".wd-frame")) f.classList.add("wd-in"); // scrolled to: the points of a line fade in
  type Colour = [number, number, number, number];
  const see = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!, wrong = new Map<string, number>(), unknown = new Set<string>(), known = new Map<string, Colour>();
  const rgba = (c: string): Colour => { const was = known.get(c); if (was) return was; see.clearRect(0, 0, 1, 1); see.fillStyle = c; see.fillRect(0, 0, 1, 1); const [r, g, b, a] = see.getImageData(0, 0, 1, 1).data, is: Colour = [r, g, b, a / 255]; known.set(c, is); return is; };
  const over = (a: Colour, b: Colour) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1) as Colour;
  const light = (c: Colour) => { const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  /** What is painted over any of `under` by the background of an element: a gradient does not reach everywhere, so what is below it stays possible. */
  const painted = (css: CSSStyleDeclaration, under: Colour[], where: string) => {
    let now = under.map((c) => over(rgba(css.backgroundColor), c));
    const sizes = css.backgroundSize.split(", "), repeats = css.backgroundRepeat.split(", ");
    // a line of a few pixels that stands somewhere once is a rule, not what the text is on
    const layers = css.backgroundImage.split(/, (?=(?:repeating-)?(?:linear|radial|conic)-gradient|url)/).filter((_, i) => !(repeats[i % repeats.length] === "no-repeat" && sizes[i % sizes.length].split(/ (?![^(]*\))/).some((d) => parseFloat(d) < 4)));
    if (layers.some((l) => l.startsWith("url"))) unknown.add(where);
    const stops = layers.flatMap((l) => [...l.matchAll(/(?:rgba?|hsla?|color|oklab|oklch|lab|lch)\([^()]*\)/g)]).map(([c]) => rgba(c));
    for (const stop of stops) if (stop[3]) now = now.concat(now.map((c) => over(stop, c)));
    return now;
  };
  const behind = (e: Element, slide: Element) => {
    const up: Element[] = []; for (let x: Element | null = e; x; x = x.parentElement) up.unshift(x);
    return up.reduce<Colour[]>((under, x) => {
      const css = getComputedStyle(x); let now = painted(css, under, x.tagName.toLowerCase());
      // what a theme lays over the whole slide, below its text
      if (x === slide) for (const side of ["::before", "::after"]) { const p = getComputedStyle(x, side); if (p.content !== "none" && p.display !== "none" && p.position === "absolute" && parseFloat(p.height) > (x as HTMLElement).offsetHeight / 2 && parseFloat(p.width) > (x as HTMLElement).offsetWidth / 2) now = painted(p, now, `slide${side}`); }
      return now;
    }, [[255, 255, 255, 1]]);
  };
  const contrast = (colour: string, under: Colour[], opacity = 1) => {
    const [r, g, b, a] = rgba(colour);
    return Math.min(...under.map((c) => { const [x, y] = [light(over([r, g, b, a * opacity], c)), light(c)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); }));
  };
  const measure = (name: string, colour: string, opacity: number, under: Colour[]) => {
    const worst = contrast(colour, under, opacity);
    if (worst < Math.min(least, wrong.get(name) ?? least)) wrong.set(name, worst);
    return worst;
  };
  const oklab = (c: Colour) => {
    const [r, g, b] = c.map((v) => (((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) + 0.05) / 1.05);
    const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const seen = (e: Element, s: Element) => { let all = 1; for (let x = e; x !== s; x = x.parentElement!) all *= Number(getComputedStyle(x).opacity); return all; };
  /** What is wrong with the dashes of the lines, by slide: two lines alike, or a legend that shows another line than the one drawn. */
  const dashes = new Set<string>();
  let all = 99, count = 0, marks = 0, buttons = 0, sampled = 0, nearest = 99;
  const near = new Map<string, number>();
  const slides = [...document.querySelectorAll<HTMLElement>(".slide")].map((s) => ({ s, tone: s.closest<HTMLElement>(".wd-frame")?.dataset.tone, of: "" }));
  // the page takes the colours of the slide in its middle: a cover that is still partly seen stands on those of the next one
  if (form === "web") slides.push(...slides.filter(({ s }) => s.matches(".cover")).map(({ s }) => ({ s, tone: "a", of: " beside a plain slide" })));
  for (const { s, tone, of } of slides) {
    if (form === "web") document.body.dataset.tone = tone;
    const kind = (["center", "cover", "split"].find((c) => s.classList.contains(c)) ?? "plain") + of, walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT);
    for (let n: Node | null; (n = walk.nextNode()); ) {
      const e = n.parentElement!;
      if (!n.textContent!.trim() || e.closest(".notes,.wd-more,.wd-swipe") || !e.getClientRects().length) continue;
      if (e.matches("tspan[style*='--wd-chart-']")) continue; // the square of a legend: with the marks of the chart, below
      const names: string[] = [];
      for (let x: Element = e; x !== s; x = x.parentElement!) { if (/^(p|li|t[hd]|h\d|a|strong|em|code|pre|blockquote|figcaption|text)$/i.test(x.tagName) || x.matches(".wd-src,.wd-todo")) names.unshift([...x.classList].find((c) => /^wd-(src|todo)$/.test(c)) ?? x.tagName.toLowerCase()); }
      const css = getComputedStyle(e);
      all = Math.min(all, measure(`${kind}, ${names.join(" ")}`, e.closest("svg") ? css.fill : css.color, seen(e, s), behind(e, s))); count++;
    }
    // a theme draws its marks in ::before, as words or as a small box, and the ::marker is then not painted
    for (const li of s.querySelectorAll("li")) {
      const own = getComputedStyle(li, "::before"), name = `${kind}, the mark of ${li.parentElement!.tagName.toLowerCase()} li`, under = behind(li, s);
      if (/^(none|normal)$/.test(own.content)) { all = Math.min(all, measure(name, getComputedStyle(li).listStyleType === "none" ? "transparent" : getComputedStyle(li, "::marker").color, 1, under)); continue; }
      const colours = own.content === '""' ? [own.backgroundColor, ...(parseFloat(own.borderTopWidth) ? [own.borderTopColor] : [])] : [own.color];
      all = Math.min(all, measure(name, colours.reduce((a, c) => (contrast(c, under) > contrast(a, under) ? c : a)), Number(own.opacity), under));
    }
    for (const svg of s.querySelectorAll(".wd-chart svg")) {
      const under = behind(svg, s), colours = new Map<string, Colour>();
      for (const e of svg.querySelectorAll("[style*='--wd-chart-']")) {
        if (!e.getClientRects().length) continue;
        const css = getComputedStyle(e), colour = /^(polyline|line)$/.test(e.tagName) ? css.stroke : css.fill, n = /--wd-chart-(\d)/.exec(e.getAttribute("style")!)![1], [r, g, b, a] = rgba(colour);
        all = Math.min(all, measure(`${kind}, colour ${n} of a chart`, colour, seen(e, s), under)); marks++;
        colours.set(n, [r, g, b, a * seen(e, s)]);
      }
      const drawn = (tag: string) => [...svg.querySelectorAll(`${tag}[style*='--wd-chart-']`)].map((e) => { const css = getComputedStyle(e); return `${css.stroke} ${css.strokeWidth} ${css.strokeDasharray} ${css.strokeDashoffset}`; }), plotted = drawn("polyline"), samples = drawn("line");
      if (samples.length) {
        sampled += samples.length;
        const own = [...svg.querySelectorAll("polyline")].map((e) => getComputedStyle(e).strokeDasharray.replace(e.style.getPropertyValue("--wd-len") + "px", "none"));
        if (new Set(own).size < Math.min(own.length, 4)) dashes.add(`${kind}: two lines have the same dashes (${own.join(" | ")})`);
        samples.forEach((s, i) => { const [a, b] = [s, plotted[i] ?? ""].map((x) => x.replace(/ \S+$/, "")); if (own[i] === "none" ? !s.includes(" none ") : a !== b) dashes.add(`${kind}: the legend shows line ${i + 1} as ${a}, and it is ${b}`); });
      }
      for (const [n, a] of colours) for (const [m, b] of colours) if (n < m) {
        const far = Math.min(...under.map((c) => { const [x, y] = [oklab(over(a, c)), oklab(over(b, c))]; return Math.hypot(...x.map((v, i) => v - y[i])); })), name = `${kind}, colours ${n} and ${m} of a chart`;
        nearest = Math.min(nearest, far); if (far < Math.min(apart, near.get(name) ?? apart)) near.set(name, far);
      }
    }
    for (const side of ["::before", "::after"]) { const css = getComputedStyle(s, side); if (css.display !== "none" && !/^(none|normal|"")$/.test(css.content)) all = Math.min(all, measure(`${kind}, the words of ${side}`, css.color, Number(css.opacity), behind(s, s))); }
  }
  // the page number and its buttons stand on whichever slide is shown, at its foot
  if (form === "present") for (let i = 1; i <= slides.length; i++) {
    (window as unknown as { webdeck: { go(n: number): void } }).webdeck.go(i);
    const s = document.querySelector(".slide.wd-active")!, counter = document.querySelector(".wd-counter")!, css = getComputedStyle(counter), under = painted(css, behind(s, s), "page number");
    const kind = ["center", "cover", "split"].find((c) => s.classList.contains(c)) ?? "plain";
    all = Math.min(all, measure(`${kind}, the page number`, css.color, Number(css.opacity), under));
    for (const b of counter.querySelectorAll("button")) if (b.getClientRects().length) { all = Math.min(all, measure(`${kind}, the button beside the page number`, getComputedStyle(b).color, Number(css.opacity), under)); buttons++; }
  }
  return { worst: all, count, marks, buttons, sampled, dashes: [...dashes], nearest, low: [...wrong], near: [...near], unknown: [...unknown] };
}, { form, least, apart });

/** The lines of a chart on the web page: one without dashes is drawn in when it is scrolled to, one with dashes of its own is there from the start,
 * and with reduced motion every one is. The page must be loaded with charts of lines. */
async function drawnIn(page: Page) {
  const wrong: string[] = [];
  for (const [when, reducedMotion, seen] of [["before it is scrolled to", "no-preference", false], ["scrolled to", "no-preference", true], ["with reduced motion", "reduce", false]] as const) {
    await page.emulateMedia({ reducedMotion });
    const lines = await page.evaluate((seen) => {
      (window as unknown as { webdeck: { setMode(m: string): void } }).webdeck.setMode("web");
      for (const f of document.querySelectorAll(".wd-frame")) f.classList.toggle("wd-in", seen);
      return [...document.querySelectorAll<SVGPolylineElement>(".wd-chart polyline")].map((e) => { const css = getComputedStyle(e); return { dashed: e.hasAttribute("stroke-dasharray"), own: css.strokeDasharray.replace(/px/g, "") === (e.getAttribute("stroke-dasharray") ?? "").replace(/ /g, ", "), hidden: parseFloat(css.strokeDashoffset) !== 0 }; });
    }, seen);
    if (lines.length < 8) wrong.push(`${when}: only ${lines.length} lines of charts were looked at`);
    if (lines.some((l) => l.dashed && (!l.own || l.hidden))) wrong.push(`${when}: a dashed line of a chart does not have its own dashes`);
    if (lines.some((l) => !l.dashed && l.hidden !== (when === "before it is scrolled to"))) wrong.push(`${when}: a line of a chart is ${when === "before it is scrolled to" ? "drawn already" : "not drawn"}`);
  }
  await page.emulateMedia({ reducedMotion: null });
  return wrong;
}

/** Text and charts that can be seen, when presented and as a web page, in the colours of the theme and in those of a customer. */
async function legible(page: Page, slug: string, load: (brand?: string) => Promise<unknown>) {
  const wrong: string[] = [];
  for (const brand of [undefined, ...(getTheme(slug).brand ? BRANDS : [])]) {
    await load(brand);
    await page.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important}" });
    if (!brand) wrong.push(...(await drawnIn(page)).map((w) => `web: ${w}`));
    for (const form of ["present", "web"] as const) {
      const found = await faint(page, form, 3, APART), known = (name: string) => Math.min(knownInChart(slug, form, name), knownInChart(`${slug} ${brand}`, form, name));
      if (process.env.CONTRAST) console.log(`${slug}, ${brand ?? "its own colours"}, ${form}: ${found.worst.toFixed(2)} at least, of ${found.count} texts and ${found.marks} marks of charts, whose colours are ${found.nearest.toFixed(3)} apart`);
      const says = (what: string) => wrong.push(`${form}${brand ? ` with the cover in ${brand}` : ""}: ${what}`);
      if (found.count < 12) says(`only ${found.count} texts were measured`);
      if (form === "present" && found.buttons < 5) says(`only ${found.buttons} buttons beside the page number were measured`);
      if (found.marks < 30) says(`only ${found.marks} marks of charts were measured`);
      for (const what of found.dashes) says(what);
      // colours that are too alike have to be told apart in some other way; those on a customer's cover are not the theme's choice
      const dashed = getTheme(slug).dashedLines;
      if (!brand && found.near.length && !dashed) says("some of its colours are too alike, and its lines are not dashed");
      if (dashed ? found.sampled < 16 : found.sampled) says(`${found.sampled} samples of lines are in the legends`);
      for (const [name, x] of found.near) if (!(x >= known(name))) says(`${name}: they are ${x.toFixed(3)} apart, and should be at least ${APART}`);
      for (const [name, x] of found.low) if (!(x >= known(name))) says(`${name}: the contrast is ${x.toFixed(2)}, and should be at least 3`);
      for (const where of found.unknown) says(`there is a picture behind the text (${where}): its contrast cannot be measured`);
    }
  }
  return wrong;
}

// straight from themes/, so an edit there needs no other step; light is the runtime's own look
const deckOf = (md: string, slug: string, primary?: string) => {
  const file = `themes/${slug}/theme.css`, css = existsSync(new URL(file, root)) ? read(file) : "";
  return buildDeck(md, { for: "readers", meta: { theme: slug, lang: "en", title: "fit" }, brand: { primary }, data, themeCss: () => css }).html;
};
// the export starts a browser of its own, and has to be told where it is: GitHub installs only the small one, whose path Playwright does not name
const server = await chromium.launchServer({ executablePath: process.env.CHROMIUM_PATH || undefined });
process.env.CHROMIUM_PATH ||= server.process().spawnfile;
const browser = await chromium.connect(server.wsEndpoint());
const problems: string[] = [], started = Date.now();
const rest = [
  { name: "public page", run: () => inFrame(browser, (md) => deckOf(md, "light")) },
  { name: "public page", run: () => unclicked((md) => deckOf(md, "light")) },
  { name: "on paper", run: () => inColour(browser, deckOf(LAYOUTS.center, "signal")) },
  { name: "free page", run: () => freePages(browser) },
  { name: "export", run: () => exported(protectHtml(deckOf(PAPER, "signal"), { viewOnly: false, watermark: { name: "Ann Lin", date: "2031-05-06" } })) },
  { name: "export without a network", run: () => offline((md) => deckOf(md, "emerald-editorial")) },
  { name: "export without fonts", run: () => withoutFonts((md) => deckOf(md, "emerald-editorial")) },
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
    const wrong = [...(await look(page)), ...(await covered(page)), ...(await centred(page)), ...(await present(page)), ...(await inStudio(page)), ...(await scrolling(page)), ...(await beside(page))];
    html = deckOf(PAPER, slug);
    await page.goto("http://deck/");
    wrong.push(...(await paper(page)));
    wrong.push(...(await legible(page, slug, (brand) => { html = deckOf((brand ? BRANDED : TEXT).join("\n\n---\n\n"), slug, brand); return page.goto("http://deck/?mode=present"); })));
    problems.push(...wrong.map((p) => `${slug}: ${p}`));
    await page.close();
  }
}));
await server.close();
if (problems.length) { console.error(problems.map((p) => `✗ ${p}`).join("\n")); process.exit(1); }
console.log(`✓ ${slugs.length} themes: footers, pictures and long slides are where they should be, on paper too (${((Date.now() - started) / 1000).toFixed(1)} s)`);
