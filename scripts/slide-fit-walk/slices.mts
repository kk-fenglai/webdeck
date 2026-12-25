// Temporary: how short one slice of the work can be: the page is laid out as slides and put back, for one slide alone.  slices.mts [1|4]
import { build, launch, show } from "./lib.mts";
import { table } from "./decks.mts";
const rate = +(process.argv[2] ?? 4), b = await launch();
for (const n of [10, 40]) {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } }); await p.addInitScript("window.__name = (f) => f");
  await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate });
  await show(p, build(Array.from({ length: n }, (_, i) => `## Slide ${i + 1}\n\n${i % 4 === 1 ? table(12, false) : i % 2 ? table(3, false) : "- one\n- two\n- three"}`).join("\n\n---\n\n"), "light", "en")); await p.waitForTimeout(600);
  const got = await p.evaluate(() => {
    const root = document.documentElement, body = document.body, frames = [...document.querySelectorAll<HTMLElement>(".wd-frame")], mid = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1];
    const flip = (hide: (i: number) => void, back: () => void) => mid(Array.from({ length: 7 }, (_, i) => { const t = performance.now(); hide(i); root.classList.add("wd-measuring"); body.classList.replace("wd-web", "wd-read"); frames[i].getBoundingClientRect(); body.classList.replace("wd-read", "wd-web"); back(); root.classList.remove("wd-measuring"); body.offsetHeight; return performance.now() - t; }));
    const css = document.head.appendChild(document.createElement("style")), clear = () => { css.textContent = ""; };
    return { whole: flip(() => {}, () => {}), others: flip((i) => { css.textContent = `.wd-frame:not(#slide-${i + 1}){content-visibility:hidden}`; }, clear), gone: flip((i) => { css.textContent = `.wd-frame:not(#slide-${i + 1}){display:none}`; }, clear) };
  });
  console.log(`${rate}x ${n} slides, one slice at least: ${got.whole.toFixed(0)} ms; the other slides not laid out ${got.others.toFixed(0)}; taken away ${got.gone.toFixed(0)}`);
  await p.close();
}
await b.close();
