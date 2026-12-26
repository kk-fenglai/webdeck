// Temporary: what it costs to know the pages of paper before the public page is printed.  ahead.mts [1|4]: how many times slower.
// "whole": everything in one go. "sliced": the same work a slide at a time, each in its own idle moment. Scrolling: the longest frame while turning the wheel.
import { slidesReader } from "@/lib/slides/frame";
import { build, launch, show } from "./lib.mts";
import { table } from "./decks.mts";
const rate = +(process.argv[2] ?? 4), b = await launch();
const list = (i: number) => `- Point ${i} about the delivery\n- Another point\n- A third one with some more words to it`;
const md = (n: number, long: boolean) => Array.from({ length: n }, (_, i) => `## Slide ${i + 1}\n\n${long && i % 4 === 1 ? table(12, false) : i % 4 === 3 ? `![](http://pic/${800 + i}x400)\n\nText ${i}` : i % 2 ? table(3, false) : list(i)}`).join("\n\n---\n\n");
const mid = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
for (const n of [10, 40]) for (const long of [false, true]) {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate });
  await p.addInitScript("window.__name = (f) => f");
  const html = slidesReader({ html: build(md(n, long), "light", "en"), lang: "en", title: "x", langs: ["en"], end: "", head: "" });
  const opens: number[] = [];
  for (let i = 0; i < 3; i++) { await show(p, html); opens.push(await p.frames()[1].evaluate(() => new Promise<number>((r) => requestAnimationFrame(() => setTimeout(() => r(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? performance.now())))))); }
  const f = p.frames()[1]; await p.waitForTimeout(600);
  const got = await f.evaluate(async () => {
    const w = (window as any).webdeck, time = (fn: () => unknown) => { const t = performance.now(); fn(); document.body.offsetHeight; return performance.now() - t; };
    const fits: number[] = [], pages: number[] = []; let total = 0;
    for (let i = 0; i < 5; i++) fits.push(time(() => w.unfit()));
    for (let i = 0; i < 5; i++) pages.push(time(() => { total = w.paper(); }));
    // the longest frame while the page scrolls, without and with the work in the middle
    const scroll = (work: boolean) => new Promise<number>((done) => { let last = performance.now(), worst = 0, k = 0; scrollTo(0, 0); const step = (t: number) => { if (k > 3) worst = Math.max(worst, t - last); last = t; if (k === 15 && work) setTimeout(() => w.paper()); scrollBy({ top: 30, behavior: "instant" }); if (++k < 40) requestAnimationFrame(step); else done(worst); }; requestAnimationFrame(step); });
    return { fits, pages, total, still: await scroll(false), work: await scroll(true) };
  });
  console.log(`${rate}x ${n} slides, ${long ? "a quarter too long" : "all fit"}: opened ${mid(opens).toFixed(0)} ms; does it fit ${mid(got.fits).toFixed(0)} (most ${Math.max(...got.fits).toFixed(0)}); with pages ${mid(got.pages).toFixed(0)} (most ${Math.max(...got.pages).toFixed(0)}), ${got.total} pages; longest frame scrolling ${got.still.toFixed(0)}, with the work in it ${got.work.toFixed(0)}`);
  await p.close();
}
await b.close();
