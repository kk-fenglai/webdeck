// Temporary: what measuring costs on a deck of 30 slides, 10 of them with a picture, on this machine and at a quarter of its speed.
import { before, build, launch, show } from "./lib.mts";
import { table } from "./decks.mts";
const md = Array.from({ length: 30 }, (_, i) => `## Slide ${i + 1}\n\n${i % 3 ? table(8, false) : `![](http://pic/${900 + i}x500)\n\nText ${i}`}`).join("\n\n---\n\n");
const b = await launch(), median = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1].toFixed(0);
for (const rate of [1, 4]) {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } }); await p.addInitScript("window.runs = 0; const c = DOMTokenList.prototype.add; DOMTokenList.prototype.add = function (...a) { if (a[0] === 'wd-measuring') runs++; return c.apply(this, a); }");
  await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate });
  await show(p, build(md, "light", "en"), "?mode=present"); await p.waitForTimeout(1500);
  const runs = await p.evaluate("runs"), one: number[] = await p.evaluate(() => Array.from({ length: 9 }, () => { const t = performance.now(); (window as any).webdeck.unfit(); return performance.now() - t; }));
  await show(p, build(md, "light", "en"), ""); await p.waitForTimeout(800); console.log(`${rate}x slower: measured ${runs} times while it opened, ${median(one)} ms each; opened as a web page: ${await p.evaluate("runs")} times`); await p.close();
}
await b.close(); void before;
