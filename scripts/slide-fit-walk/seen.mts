// Temporary: the studio's slide view always shows the long slide one goes to. Ten fresh studios in each language.  seen.mts [chromium|firefox|webkit] <folder build.mjs wrote>
// OUT names a folder for pictures: right after the turn, when it is opaque, and a second later.
import { writeFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { check, done } from "./lib.mts";
import { deck, FITS, LONG } from "./decks.mts";
const out = process.env.OUT, engine = process.argv[2];
process.env.SHOTS = "1"; // the studio's own checks are another part
const { open, browser, frame } = await import("./studio.mts");
const ROUNDS = 10, took: number[] = [], atOnce: { run: string; opacity: string; share: number }[] = [];
/** How many pixels of the slide are not its ground: what a person can see of its letters. */
const ink = (page: Page, png: Buffer, box: { x: number; y: number; width: number; height: number }) => page.evaluate(async ({ png, box }) => {
  const i = new Image(); i.src = `data:image/png;base64,${png}`; await i.decode();
  const c = document.createElement("canvas"); c.width = box.width; c.height = box.height - 60; const g = c.getContext("2d")!; g.drawImage(i, -box.x, -box.y); // not the button at the foot
  const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0;
  for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - d[0]) + Math.abs(d[k + 1] - d[1]) + Math.abs(d[k + 2] - d[2]) > 180) n++;
  return n;
}, { png: png.toString("base64"), box });
const jobs = Array.from({ length: ROUNDS }, (_, i) => (["zh", "en"] as const).map((lang) => async () => {
  const zh = lang === "zh", run = `${lang} ${i + 1}`, p = await open(deck([FITS(zh)[0], LONG[0][1](zh)], zh), { size: "desktop", lang });
  await p.getByRole("group", { name: zh ? "预览模式" : "Preview mode" }).getByRole("button").first().click();
  await p.waitForFunction(() => (document.querySelector("iframe")?.contentWindow as any)?.webdeck?.mode === "present"); await p.waitForTimeout(700);
  const f = frame(p);
  await f.evaluate(() => {
    const w = window as any, third = document.querySelectorAll<HTMLElement>(".slide:not(.wd-page)")[2]; let from = 0;
    w.state = () => { const all = [...document.querySelectorAll(".slide.wd-active")], css = getComputedStyle(all[0]); return { active: all.length, is: [...document.querySelectorAll(".slide:not(.wd-page)")].indexOf(all[0]) + 1, slide: w.webdeck.index, opacity: css.opacity, visibility: css.visibility }; };
    w.good = (s: any) => s.active === 1 && s.is === 3 && s.slide === 3 && s.opacity === "1" && s.visibility === "visible";
    // from the moment the slide is the active one, whoever turned it
    w.seen = new Promise((done) => new MutationObserver((_, o) => {
      if (w.webdeck.index !== 3 && !third.classList.contains("wd-active")) return;
      o.disconnect(); from = performance.now(); w.first = getComputedStyle(third).opacity;
      const step = () => { const s = w.state(), ms = performance.now() - from; if (w.good(s) || ms > 3000) done({ ...s, good: w.good(s), ms: Math.round(ms) }); else setTimeout(step, 4); }; step();
    }).observe(third, { attributes: true, attributeFilter: ["class"] }));
  });
  // as a person does it: the third in the list
  await p.locator("aside nav button").nth(2).click();
  const early = await f.evaluate(() => (window as any).state()), shot0 = await p.screenshot();
  const got = await f.evaluate(() => Promise.race([(window as any).seen, new Promise((r) => setTimeout(() => r({ good: false, why: "never the active one", ...(window as any).state() }), 6000))])) as any, shot1 = await p.screenshot();
  check(`${run}: slide 3 alone is active, opaque and visible within 3 seconds`, got.good, got);
  await p.waitForTimeout(1000);
  const later = await f.evaluate(() => { const s = (window as any).state(); return { ...s, good: (window as any).good(s) }; }), shot2 = await p.screenshot();
  check(`${run}: and a second later`, later.good, later);
  const box = (await p.locator("iframe").first().boundingBox())!, [a, b, c] = [await ink(p, shot0, box), await ink(p, shot1, box), await ink(p, shot2, box)];
  check(`${run}: its letters are in the picture, as many as a second later`, c > 2000 && b >= c * 0.97 && b <= c * 1.03, [a, b, c]);
  took.push(got.ms); atOnce.push({ run, opacity: `${early.is} ${early.opacity}`, share: Math.round((a / c) * 100) });
  if (out && (i === 0 || a < c * 0.9 || !got.good)) for (const [name, png] of [["at-once", shot0], ["opaque", shot1], ["later", shot2]] as const) writeFileSync(`${out}/seen-${lang}-${i + 1}-${name}.png`, png);
  await p.close();
})).flat();
// one at a time: how long it takes is measured
for (const job of jobs) await job();
await browser.close();
took.sort((a, b) => a - b);
console.log(`${engine}: opaque after ${took[0]} to ${took.at(-1)} ms (middle ${took[took.length >> 1]})`);
console.log(`${engine}: a picture right after the turn shows this share of the letters: ${atOnce.map((x) => `${x.run}: ${x.share}% (${x.opacity})`).join(", ")}`);
done(ROUNDS * 2 * 3);
