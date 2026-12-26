// Temporary: one finger, on slides that fit and slides that do not, when presenting and in the studio's slide view.  swipe.mts [chromium|firefox|webkit] <folder build.mjs wrote>
// Playwright has a real finger in Chromium only (see moves.mts, which scrolls with it). Here the page is told of one in all three:
// what turns a page is decided by script. OUT names a folder for pictures.
import type { Frame, Page } from "playwright-core";
import { build, check, done, show } from "./lib.mts";
import { deck, FITS, LONG } from "./decks.mts";
const out = process.env.OUT;
process.env.SHOTS = "1"; // the studio's own checks are another part
const { open, shown, browser } = await import("./studio.mts");

/** One finger over the middle of the shown slide by (dx, dy). */
const swipe = async (at: Page | Frame, dx: number, dy = 0) => {
  await at.evaluate(([dx, dy]) => {
    const s = document.querySelector(".wd-active")!, x = innerWidth / 2 - dx / 2, y = innerHeight / 2 - dy / 2;
    for (const [i, type] of ["touchstart", "touchmove", "touchmove", "touchend"].entries()) {
      const t = [{ clientX: x + dx * i / 3, clientY: y + dy * i / 3, identifier: 0, target: s }];
      s.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: type === "touchend" ? [] : t, changedTouches: t }));
    }
  }, [dx, dy]);
  await at.waitForTimeout(150);
};
type Row = { row: number; whole: boolean };
const look = (at: Page | Frame) => at.evaluate(() => {
  const s = document.querySelector<HTMLElement>(".wd-active")!, b = document.querySelector(".wd-below")!, r = b.getBoundingClientRect(), foot = Math.min(innerHeight, ...[document.querySelector(".wd-counter")!.getBoundingClientRect(), r].filter((x) => x.height).map((x) => x.top));
  const rows: Row[] = [...s.querySelectorAll("tr,li")].map((e, row) => { const c = (e.tagName === "TR" ? [...e.children] : [e]).map((x) => { const q = document.createRange(); q.selectNodeContents(x); return q.getBoundingClientRect(); }); return { row, whole: Math.min(...c.map((r) => r.top)) >= -1 && Math.max(...c.map((r) => r.bottom)) <= foot + 1 }; });
  const last = Math.max(...[...s.querySelectorAll("td,li,p,pre,img")].map((e) => e.getBoundingClientRect().bottom));
  return { index: (window as any).webdeck.index as number, top: Math.round(s.scrollTop), max: s.scrollHeight - s.clientHeight, whole: rows.filter((x) => x.whole).map((x) => x.row), rows: rows.length, last, high: innerHeight,
    below: b.classList.contains("wd-on") && r.width > 40 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && getComputedStyle(b).visibility === "visible" };
});
const SIZES = { portrait: { width: 390, height: 844 }, landscape: { width: 844, height: 390 } };
const says = (name: string, ok: unknown, said?: unknown) => check(name, ok, said);

const jobs: (() => Promise<void>)[] = [];
// 1 cover, 2 fits, 3 does not, 4 the last
for (const [size, viewport] of Object.entries(SIZES)) for (const [name, md] of [LONG[0], LONG[1]]) jobs.push(async () => {
  const p = await browser.newPage({ viewport }), at = `presenting, ${size}, ${name}`;
  await show(p, build(deck([FITS(false)[0], md(false)], false), "light", "en"), "?mode=present"); await p.waitForTimeout(500);
  const go = async (n: number) => { await p.evaluate((n) => (window as any).webdeck.go(n), n); await p.waitForTimeout(100); };
  await go(2);
  await swipe(p, 0, -200); says(`${at}: up, on a slide that fits, turns nothing`, (await look(p)).index === 2);
  await swipe(p, -20); says(`${at}: a finger that hardly moved turns nothing`, (await look(p)).index === 2);
  await swipe(p, 160); says(`${at}: to the right, a slide that fits turns back`, (await look(p)).index === 1);
  await swipe(p, -160); await swipe(p, -160); let now = await look(p);
  says(`${at}: to the left, a slide that fits turns at once`, now.index === 3 && now.top === 0, now);
  says(`${at}: the long slide says there is more`, now.below, now);
  await swipe(p, -30, -160); says(`${at}: up on a long slide turns nothing`, (await look(p)).index === 3);
  const seen = new Set<number>(); let before = now, back = true, swipes = 0;
  for (; now.index === 3 && swipes < 30; swipes++) { now.whole.forEach((r) => seen.add(r)); before = now; await swipe(p, -160); now = await look(p); if (now.index === 3 && now.top <= before.top) back = false; }
  says(`${at}: to the left, a long slide shows every line before it turns`, now.index === 4 && seen.size === before.rows && back && swipes > 1, [swipes, seen.size, before.rows]);
  says(`${at}: and it turns only where nothing is below`, before.whole.at(-1) === before.rows - 1 && !before.below, before);
  await go(3); await p.evaluate(() => { document.querySelector(".wd-active")!.scrollTop = 1e5; }); await p.waitForTimeout(100);
  await swipe(p, 0, -200); says(`${at}: up at the end of a long slide turns nothing`, (await look(p)).index === 3);
  const end = (await look(p)).top; await swipe(p, 160); const up = await look(p); says(`${at}: to the right, it goes back up first`, up.index === 3 && up.top < end, [end, up]);
  for (let i = 0; i < 20 && (await look(p)).index === 3; i++) await swipe(p, 160);
  says(`${at}: and then turns back`, (await look(p)).index === 2); await p.close();
});
for (const size of ["desktop", "phone"] as const) for (const lang of ["zh", "en"] as const) for (const [name, md] of [LONG[0], LONG[1]]) jobs.push(async () => {
  const zh = lang === "zh", p = await open(deck([FITS(zh)[0], md(zh)], zh), { size, lang, touch: true }), at = `studio, ${size}, ${lang}, ${name}`;
  await p.getByRole("group", { name: zh ? "预览模式" : "Preview mode" }).getByRole("button").first().click(); await p.waitForTimeout(700);
  const f = () => p.frames().find((x) => x !== p.mainFrame())!;
  await p.waitForFunction(() => (document.querySelector("iframe")?.contentWindow as any)?.webdeck?.mode === "present"); await p.waitForTimeout(700);
  const picked = () => p.evaluate(() => [...document.querySelectorAll("aside nav button")].findIndex((b) => b.getAttribute("aria-current") === "true") + 1);
  await swipe(f(), -120); says(`${at}: to the left shows and selects the slide after`, (await look(f())).index === 2 && (await picked()) === 2, [await look(f()), await picked()]);
  await swipe(f(), -120); const long = await look(f());
  says(`${at}: again, to the long slide, from its top`, long.index === 3 && long.top === 0 && (await picked()) === 3, long);
  says(`${at}: before it is turned, one can see that there is more below`, long.below && long.max > 0, long);
  await shown(p, 3);
  if (out) await p.screenshot({ path: `${out}/studio-slide-${name}-${lang}-${size}-1-top.png` });
  await swipe(f(), 0, -100); says(`${at}: up turns nothing`, (await look(f())).index === 3);
  // what a finger scrolls, scrolled to the end: no empty screen after the last line, and nothing said to be below
  await f().evaluate(() => { document.querySelector(".wd-active")!.scrollTop = 1e5; }); await f().waitForFunction(() => !document.querySelector(".wd-below.wd-on"), null, { timeout: 3000 }).catch(() => {}); const end = await look(f());
  says(`${at}: at its end the last line is there, near the foot, and nothing is said to be below`, end.last <= end.high + 1 && end.last > end.high * 0.7 && !end.below, end);
  await shown(p, 3);
  if (out) await p.screenshot({ path: `${out}/studio-slide-${name}-${lang}-${size}-2-end.png` });
  await f().evaluate(() => { document.querySelector(".wd-active")!.scrollTop = 0; }); await p.waitForTimeout(150);
  const seen = new Set<number>(); let now = await look(f());
  for (let i = 0; i < 20; i++) { now.whole.forEach((r) => seen.add(r)); if (!now.below) break; await f().locator(".wd-below").click(); await p.waitForTimeout(150); now = await look(f()); }
  says(`${at}: the button leads on to the end, and no line is under it and then passed`, seen.size === now.rows && !now.below && now.index === 3, [seen.size, now]);
  await swipe(f(), -120); says(`${at}: to the left the long slide turns at once`, (await look(f())).index === 4 && (await picked()) === 4, [await look(f()), await picked()]);
  await swipe(f(), 120); says(`${at}: and to the right back to it`, (await look(f())).index === 3 && (await picked()) === 3); await p.close();
});
await Promise.all([0, 1].map(async () => { for (let j; (j = jobs.shift()); ) await j(); }));
await browser.close();
done(4 * 11 + 8 * 8);
