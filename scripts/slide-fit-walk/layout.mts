// Temporary: the pages of paper as each browser lays them out for print. Firefox and WebKit write no PDF for us, so this ends at the layout.
//   layout.mts [chromium|firefox|webkit]
import { slidesReader } from "@/lib/slides/frame";
import { PAPER, paper } from "../verify-fit-paper.ts";
import { build, check, done, launch, show, THEMES, type Engine } from "./lib.mts";
import type { DeckData } from "../../packages/deck/src/index.ts";

const browser = await launch((process.argv[2] ?? "chromium") as Engine), jobs = [...THEMES];
const values = Object.fromEntries([1, 2, 3, 4].map((i) => [`v${i}`, { key: `v${i}`, label: "x", value: i * 900, source: null, edited: null }]));
const data = { values, charts: { bar: { key: "bar", type: "bar", title: "Orders", categories: ["Q1", "Q2", "Q3", "Q4"], series: [{ name: "2026", valueKeys: ["v1", "v2", "v3", "v4"] }] } } } as unknown as DeckData;
const open = async (html: string) => { const p = await browser.newPage({ viewport: { width: 1280, height: 720 } }); await p.addInitScript("window.__name = (f) => f"); await show(p, html); return p; };
await Promise.all([0, 1].map(async () => { for (let theme; (theme = jobs.shift()); ) {
  const p = await open(build(PAPER, theme, "en", data)), wrong = await paper(p);
  check(`${theme}: every line on paper once, whole, in its order`, !wrong.length, wrong); await p.close();
} }));
// the public page: made when the reader reaches for the menu, and shown only at the height that holds them all
const p = await open(slidesReader({ html: build(PAPER, "light", "en", data), lang: "en", title: "x", langs: ["en"], end: "", head: "" })), f = p.frames()[1];
await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-slides"));
const told = () => p.evaluate(() => +getComputedStyle(document.documentElement).getPropertyValue("--wd-pages"));
const seen = () => f.evaluate(() => [...document.querySelectorAll<HTMLElement>(".wd-page")].filter((s) => s.offsetHeight).length);
check("public page: nothing is made as it opens", (await told()) === 0 && !(await f.locator(".wd-page").count()));
await f.evaluate(() => document.documentElement.dispatchEvent(new MouseEvent("mouseleave"))); await p.waitForTimeout(600);
const n = await told(), total = await f.evaluate(() => (window as any).webdeck.total);
check("public page: it hears of the pages, and the screen shows none of them", n > total && (await seen()) === 0, [n, total, await seen()]);
await p.emulateMedia({ media: "print" }); await p.waitForTimeout(300);
const high = await p.evaluate(() => document.querySelector("iframe")!.getBoundingClientRect().height), shown = await seen();
check("public page: laid out for print it is as high as all pages, and shows them", high === n * 720 && shown > n - total, [high, n * 720, shown, n - total]);
await browser.close();
done(THEMES.length + 3);
