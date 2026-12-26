// Temporary: a phone turned while presenting, 30 times: when the page takes the new size, and where the last line ends when one goes on right then, and later.  turned.mts <engine>
import { build, check, done, launch, show, type Engine } from "./lib.mts";
import { deck, FITS, table } from "./decks.mts";
const b = await launch(process.argv[2] as Engine), html = build(deck([FITS(false)[0], `## Prices\n\n${table(12, false)}`], false), "light", "en"); let n = 0;
const one = async (i: number) => {
  const p = await b.newPage({ viewport: { width: 1366, height: 900 } }); await show(p, html, "?mode=present#/3");
  await p.evaluate(() => { (window as any).at = 0; addEventListener("resize", () => { (window as any).at = performance.now(); }); }); await p.keyboard.press("PageDown");
  const t0 = await p.evaluate(() => performance.now()); await p.setViewportSize({ width: 844, height: 390 });
  const look = () => p.evaluate(() => { const s = document.querySelector(".wd-active")!, r = document.createRange(); r.selectNodeContents([...s.querySelectorAll("td")].at(-1)!); return { heard: (window as any).at, inner: innerHeight, high: Math.round(s.getBoundingClientRect().height), top: Math.round(s.scrollTop), max: s.scrollHeight - s.clientHeight, gap: Math.round(document.querySelector(".wd-counter")!.getBoundingClientRect().top - r.getBoundingClientRect().bottom) }; });
  await p.waitForTimeout(200); const early = await look();
  await p.waitForFunction(() => Math.abs(document.querySelector(".wd-active")!.getBoundingClientRect().height - innerHeight) < 1 && innerHeight === 390, null, { timeout: 5000 }).catch(() => {});
  const ready = await look(); for (let k = 0; k < 9; k++) { const s = await look(); if (s.top >= s.max - 2) break; await p.keyboard.press("PageDown"); }
  const end = await look(); if (early.high !== 390 || end.gap < -1) console.log(`${i}: heard after ${Math.round(ready.heard - t0)} ms`, JSON.stringify({ early, ready, end }));
  check(`turned ${i}: the last line stands clear of the page number`, end.gap >= -1, end); await p.close();
};
await Promise.all([0, 1].map(async () => { while (n < 30) await one(n++); })); await b.close(); done(30);
