// Temporary: the PDF of slides that do not fit, read back: every line whole on one page, once, in its order.
//   pages.mts [theme ...]   OLD=1: the runtime before this branch, which must fail.   SAVE=<folder>: keeps the files.
import { writeFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { getDocumentProxy } from "unpdf";
import type { DeckData } from "../../packages/deck/src/index.ts";
import { before, build, check, done, launch, show, THEMES } from "./lib.mts";
import { deck, FITS, LONG, table } from "./decks.mts";

const themes = process.argv.length > 2 ? process.argv.slice(2) : THEMES;
const words = (n: number, mark: string) => Array.from({ length: n }, (_, i) => `${mark}${i}; is a sentence about one more thing that was agreed on.`).join(" ");
const items = (n: number, mark: string) => Array.from({ length: n }, (_, i) => `${mark}${i}; point that has some words to it`);
const values = Object.fromEntries([1, 2, 3, 4].map((i) => [`v${i}`, { key: `v${i}`, label: "x", value: i * 900, source: null, edited: null }]));
const data = { values, charts: { bar: { key: "bar", type: "bar", title: "Orders", categories: ["Q1", "Q2", "Q3", "Q4"], series: [{ name: "2026", valueKeys: ["v1", "v2", "v3", "v4"] }] } } } as unknown as DeckData;
const wide = (name: string, last: string) => `<!-- .class: split -->\n\n## ${name}\n\n### L\n\n${items(16, "w").map((l) => `- ${l} and to the factory`).join("\n")}\n\n${last}\n\n### R\n\n- short`;
/** Name, Markdown, and whether the columns are read one by one. */
const MORE: [string, string][] = [
  ["ordered", `## Steps\n\n${items(20, "w").map((l, i) => `${i + 1}. ${l}`).join("\n")}`],
  ["nested", `## Nested\n\n- top\n${items(20, "w").map((l) => `  - ${l}`).join("\n")}\n- last`],
  ["paragraph", `## One long paragraph\n\n${words(60, "w")}`],
  ["long item", `## One long item\n\n- ${words(60, "w")}\n- short`],
  ["code", `## Code\n\n\`\`\`\n${items(60, "w").join("\n")}\n\`\`\`\n\nAfter it`],
  ["columns", `<!-- .class: split -->\n\n## Columns\n\n### Left\n\n${items(16, "w").map((l) => `- ${l}`).join("\n")}\n\n### Right\n\n${items(22, "z").map((l) => `- ${l}`).join("\n")}`],
  ["wide table", wide("Wide one", `| Item | Price in dollars | Finish of the surface | Certificate |\n|---|---|---|---|\n| w16;HX-ANODISED | US$1.20 | Electropolished | ISO-9001-2015 |`)],
  ["wide code", wide("Wide two", `\`\`\`\nw16; const order = await client.orders.create({ model: 1, quantity: 2 });\n\`\`\``)],
  ["wide address", wide("Wide three", `- https://www.example.com/w16;/catalogue_2027/anodised_aluminium_HX200/specification`)],
  ["bare", `## Bare\n\n<table>${items(12, "w").map((l) => `<tr><td>${l}, and every order is inspected before it leaves the factory with a copy of the report</td><td>every order is inspected before it leaves</td></tr>`).join("")}<tr><td>https://www.example.com/w12;/catalogue_2027/anodised_aluminium_HX200/specification.pdf</td><td>x</td></tr></table>`],
  ["centre", `<!-- .class: center -->\n\n## Centre\n\n${items(16, "w").join("\n\n")}`],
  ["headings", `## Parts\n\n${items(9, "w").map((l, i) => `### Part${i}\n\n${l}`).join("\n\n")}`],
  ["chart", `## Chart\n\n${items(6, "w").map((l) => `- ${l}`).join("\n")}\n\n{{chart:bar}}\n\nAfter it`],
  ["row", `## A row higher than a page\n\n| Model | Text |\n| --- | --- |\n| r1 | short |\n| r2 | ${words(90, "w")} |\n| r3 | short |`],
  ["picture", `## Picture\n\n${items(5, "w").map((l) => `- ${l}`).join("\n")}\n\n![](http://pic/900x1200)\n\nAfter it`],
];
export const DECK = deck([FITS(false)[0], `## Prices\n\n${table(24, false)}`, ...MORE.map(([, md]) => md)], false);
const NAMES = ["cover", "fits", "table", ...MORE.map(([n]) => n), "end"];
void LONG;

export const pdfOf = (page: Page) => page.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true });
export async function read(pdf: Buffer) {
  const doc = await getDocumentProxy(new Uint8Array(pdf)), pages: { text: string; bottom: number; top: number; high: number }[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n), k = 720 / p.getViewport({ scale: 1 }).height;
    pages.push((await p.getTextContent()).items.flatMap((i) => ("str" in i && i.str.trim() ? [{ text: i.str, bottom: 720 - i.transform[5] * k, high: Math.abs(i.transform[3]) * k, top: 720 - (i.transform[5] + i.transform[3]) * k }] : [])));
  }
  return pages;
}
if (process.argv[1].endsWith("pages.mts")) {
  const browser = await launch(), jobs = [...themes];
  await Promise.all([0, 1].map(async () => { for (let theme; (theme = jobs.shift()); ) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), html = build(DECK, theme, "en", data);
    await show(page, process.env.OLD ? before(html) : html);
    const pdf = await pdfOf(page), pages = await read(pdf), printed = await page.evaluate(() => (window as any).webdeck.printed);
    if (process.env.SAVE) writeFileSync(`${process.env.SAVE}/${theme}.pdf`, pdf);
    const foot = await page.evaluate(() => 720 - (parseFloat(getComputedStyle(document.querySelector(".slide")!).getPropertyValue("--wd-foot")) || 46));
    void printed;
    // the text of each page without its spaces, which themes put between letters, and where each letter stands
    const all = pages.map((p) => p.map((i) => i.text.replace(/\s/g, "")).join("")), letters = pages.map((p) => p.flatMap((i) => [...i.text.replace(/\s/g, "")].map(() => i)));
    const at = (re: RegExp) => all.flatMap((a, n) => [...a.matchAll(re)].map((m) => ({ n, is: m[1], ...letters[n][m.index] })));
    console.log(theme, pages.length, "pages");
    if (process.env.SHOW) all.forEach((a, i) => console.log(` ${i + 1}: ${a.slice(0, 60)} … ${a.slice(-40)}`));
    // as they stand on the page: a theme may draw a code box before the list above it
    const w = at(/w(\d+);/gi).sort((a, b) => a.n - b.n || (Math.abs(a.bottom - b.bottom) < 4 ? 0 : a.bottom - b.bottom)), z = at(/z(\d+);/g), rows = at(/HX-(\d{3})/g).slice(2);
    const want = MORE.flatMap(([, md]) => [...md.matchAll(/w(\d+);/g)].map((m) => m[1])).join();
    const missing = (got: string[], all: string[]) => { const i = all.findIndex((x, k) => got[k] !== x); return [got.length, all.length, `from ${i}`, got.slice(i - 2, i + 3), all.slice(i - 2, i + 3)]; };
    const whole = (l: typeof z) => l.every((x) => x.top >= 0 && x.bottom <= foot + 1);
    check(`${theme}: every line once, in its order`, w.map((x) => x.is).join() === want, missing(w.map((x) => x.is), want.split(",")));
    check(`${theme}: the right column too`, z.map((x) => x.is).join() === Array.from({ length: 22 }, (_, i) => i).join(), z.length);
    check(`${theme}: every line whole above the foot`, whole(w) && whole(z) && whole(rows), [...w, ...z, ...rows].filter((x) => x.bottom > foot + 1 || x.top < 0).slice(0, 3));
    check(`${theme}: every row of the table once, in its order`, rows.map((r) => r.is).join() === Array.from({ length: 24 }, (_, i) => 200 + i * 10).join(), rows.map((r) => r.is).join());
    const title = pages.findIndex((_, n) => /^.{0,6}Columns/i.test(all[n]) && /z0;/.test(all[n]));
    const under = title < 0 ? [] : pages[title].filter((i) => /[wz]\d+;|Left|Right/i.test(i.text)).filter((i) => i.top < pages[title].find((x) => /Columns/i.test(x.text))!.bottom);
    check(`${theme}: columns start below the title`, title > 0 && !under.length, under[0]);
    const heads = [...new Set(rows.map((r) => r.n))].map((n) => /unitprice/i.test(all[n]) && /leadtime/i.test(all[n]));
    check(`${theme}: the head of the table on each of its pages`, heads.length > 1 && heads.every(Boolean), heads);
    const last = all.find((a) => /last/.test(a)), numbered = all.find((a) => /w19;/.test(a));
    check(`${theme}: lists count on`, (theme !== "vellum" || /(02last|last02)/.test(last!)) && /(20\.?w19;|w19;[a-z]+20)/.test(numbered!), [last?.slice(-60), numbered?.slice(-60)]);
    await page.close();
  } }));
  await browser.close();
  void NAMES;
  done(themes.length * 7);
}
