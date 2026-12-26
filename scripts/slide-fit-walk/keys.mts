// Temporary: the list of slides that do not fit, used with the keyboard, again and again.  keys.mts <engine> <folder build.mjs wrote>
import { check, done } from "./lib.mts";
import { deck, LONG, table } from "./decks.mts";
process.env.SHOTS = "1";
const { open, note, at, frame, browser } = await import("./studio.mts"), ROUNDS = 20, jobs = Array.from({ length: ROUNDS }, (_, i) => i);
await Promise.all([0, 1].map(async () => { for (let i; (i = jobs.shift()) !== undefined; ) {
  const p = await open(deck([`## 三个系列的价格和交期\n\n${table(12, true)}`, LONG[7][1](true), LONG[8][1](true)], true)), log: unknown[] = [], t = Date.now();
  const on = async (what: string) => log.push([what, Date.now() - t, await p.evaluate(() => { const e = document.activeElement!; return `${e.tagName} ${(e.textContent ?? "").slice(0, 8)}`; })]);
  await note(p).getByRole("button").focus(); await on("focus"); await p.keyboard.press("Enter"); await note(p).locator("li").allInnerTexts(); await on("opened");
  await p.keyboard.press("Tab"); await on("Tab"); await p.keyboard.press("Tab"); await on("Tab"); await p.keyboard.press("Enter");
  let n = 0; const from = Date.now(); while ((await at(p)).index !== 3 && Date.now() - from < 6000) { await p.waitForTimeout(50); n++; } const ms = Date.now() - from, first = await at(p); await p.waitForTimeout(700); const last = await at(p);
  check(`round ${i}: the third slide is reached and stays`, last.index === 3, [ms, first, last, log]);
  console.log(`round ${i}: ${ms} ms, ${JSON.stringify([last, log.map((x) => (x as string[])[2])])}`); await p.close();
} }));
await browser.close(); done(ROUNDS); void frame;
