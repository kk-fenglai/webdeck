// Temporary: the public page printed again and again; is the paper of the second time right.  again.mts [path of a browser]
import { chromium } from "playwright-core";
import { slidesReader } from "../../apps/web/lib/slides/frame.ts";
import { build } from "./lib.mts";
import { pdfOf, read } from "./pages.mts";
import { deck, FITS, LONG } from "./decks.mts";
const b = await chromium.launch({ executablePath: process.argv[2] || undefined }), html = slidesReader({ html: build(deck([FITS(false)[0], LONG[0][1](false)], false), "light", "en"), lang: "en", title: "x", langs: ["en"], end: "", head: "" }).replace(`if(!ready){ready=true;tell("webdeck:ready")}`, () => `if(!ready){ready=true;if(document.activeElement===f){f.blur();f.focus()}tell("webdeck:ready")}`);
console.log(b.version());
type P = import("playwright-core").Page;
const count = async (p: P) => { const pages = await read(await pdfOf(p)); return `${pages.length} pages, ${new Set(pages.map((x) => x.map((i) => i.text.replace(/\s/g, "")).join("")).join("").match(/HX-\d{3}/g)).size} rows, ${pages.filter((x) => !x.length).length} empty`; };
/** Opens at a size, does the steps, prints. */
const run = async (name: string, size: [number, number], query: string, steps: (p: P) => Promise<unknown>) => {
  const p = await b.newPage({ viewport: { width: size[0], height: size[1] } }); await p.addInitScript("window.__name = (f) => f");
  await p.route(/^https?:/, (r) => (r.request().url().startsWith("http://deck/") ? r.fulfill({ contentType: "text/html; charset=utf-8", body: html }) : r.abort()));
  await p.goto("http://deck/" + query); await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-slides")); await p.waitForTimeout(300);
  await steps(p); console.log(`${name}: ${await count(p)} | again ${await count(p)}`); await p.close();
};
const ready = async (p: P) => { await p.keyboard.press("Control"); await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-pages")); };
const present = (p: P) => p.frames()[1].evaluate(() => (window as any).webdeck.setMode("present"));
for (const size of [[1280, 720], [1536, 730], [500, 900]] as [number, number][]) {
  await run(`presenting ${size}, ready`, size, "?mode=present", ready);
  await run(`presenting ${size}, third slide, ready`, size, "?mode=present#/3", ready);
  await run(`web ${size}, ready, then presenting`, size, "", async (p) => { await ready(p); await present(p); await p.waitForTimeout(1000); });
}
for (const ms of [0, 30, 100, 300]) await run(`ready, narrower, ${ms} ms`, [1280, 720], "", async (p) => { await ready(p); await p.setViewportSize({ width: 500, height: 900 }); await p.waitForTimeout(ms); });
await run("ready, printed, narrower, printed at once, presenting, 1 s", [1280, 720], "", async (p) => { await ready(p); await count(p); await p.setViewportSize({ width: 500, height: 900 }); console.log("  at once:", await count(p)); await p.waitForTimeout(500); console.log("  later:", await count(p)); await present(p); await p.waitForTimeout(1000); });
await b.close();
