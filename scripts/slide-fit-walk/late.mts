// Temporary: a picture that arrives while the reader turns the wheel must not stop the slide from moving.
// 24 turns of 40px, one every 25 ms, with a picture arriving at four moments. "at once": the same runtime without the waiting.
import { build, check, done, launch, show } from "./lib.mts";
import { deck, table } from "./decks.mts";
const b = await launch(), html = build(deck([table(40, false)], false), "light", "en");
const old = html.replace('if (late !== null) fitLate();', ""); if (old === html) throw new Error("the waiting is not in the runtime");
const one = async ([name, h]: [string, string]) => {
  const p = await b.newPage({ viewport: { width: 1366, height: 900 } });
  await show(p, h, "?mode=present#/2"); await p.waitForTimeout(600); await p.mouse.move(600, 400);
  const tops: number[] = [];
  for (let i = 0; i < 8; i++) {
    await p.evaluate(() => { document.querySelector(".wd-active")!.scrollTo({ top: 0, behavior: "instant" }); }); await p.waitForTimeout(300);
    await p.evaluate((n) => { for (const t of [0, 90, 180, 330]) setTimeout(() => document.querySelector(".wd-active")!.dispatchEvent(new Event("load")), t + n); }, i * 7);
    for (let k = 0; k < 24; k++) { await p.mouse.wheel(0, 40); await p.waitForTimeout(25); }
    await p.waitForTimeout(500); tops.push(await p.evaluate(() => Math.round(document.querySelector(".wd-active")!.scrollTop)));
  }
  await p.close(); console.log(`${name}: ${tops.join(" ")}`); return tops;
};
const tops = await one(["waits", html]); if (process.env.OLD) await one(["at once", old]);
check("no turn of the wheel is lost", tops.every((t) => t === 960), tops); await b.close(); done(1);
