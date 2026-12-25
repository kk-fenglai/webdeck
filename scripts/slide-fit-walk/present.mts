// Temporary: presenting slides that do not fit, in a real browser.  present.mts [chromium|firefox|webkit] [theme ...]   SCREEN=lying, ONLY=split: that one alone   OLD=1: the runtime before this branch, which must fail.
import type { Page } from "playwright-core";
import { before, build, check, done, launch, show, THEMES, type Engine } from "./lib.mts";
import { deck, FITS, LONG } from "./decks.mts";

const KINDS = LONG.filter(([name]) => !process.env.ONLY || name === process.env.ONLY);
const [engine = "chromium", ...only] = process.argv.slice(2);
const themes = only.length ? only : THEMES;
const page1 = (md: string, theme: string, lang: string) => { const html = build(md, theme, lang); return process.env.OLD ? before(html) : html; };
const SCREENS = { desktop: { width: 1366, height: 900 }, small: { width: 1280, height: 720 }, phone: { width: 390, height: 844 }, lying: { width: 568, height: 320 } };

/** The lines of the shown slide that can be read now: on the slide, on the screen and under no button. */
const readable = (page: Page) => page.evaluate(() => {
  const s = document.querySelector<HTMLElement>(".slide.wd-active")!, b = s.getBoundingClientRect(), k = b.width / s.offsetWidth, all: string[] = [], seen: string[] = [];
  const over = [...document.querySelectorAll<HTMLElement>(".wd-counter, .wd-below")].filter((e) => getComputedStyle(e).display !== "none").map((e) => e.getBoundingClientRect());
  const walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT);
  for (let n = 0; walk.nextNode(); n++) {
    const t = walk.currentNode as Text;
    if (!t.data.trim() || t.parentElement!.closest(".notes,svg")) continue;
    const range = document.createRange(); range.selectNodeContents(t);
    const step = t.parentElement!.closest(".wd-step"), hidden = step && !step.classList.contains("wd-shown");
    [...range.getClientRects()].forEach((r, i) => {
      if (r.width < 1) return;
      const id = `${n}.${i} ${t.data.trim().slice(0, 14)}`;
      all.push(id);
      const clear = over.every((o) => o.left >= r.right || o.right <= r.left || o.top >= r.bottom - k || o.bottom <= r.top);
      if (!hidden && r.top >= b.top - k && r.bottom <= b.bottom + k && clear) seen.push(id);
    });
  }
  const picture = s.querySelector("img")?.getBoundingClientRect();
  return { all, seen, index: window.webdeck.index, top: s.scrollTop, below: !!document.querySelector(".wd-below.wd-on"), left: s.scrollLeft, picture: picture && { reached: (picture.bottom - b.bottom) / k } };
});
declare global { interface Window { webdeck: any } }
const browser = await launch(engine as Engine);
let expected = 0;
const says = (name: string, ok: unknown, said?: unknown) => { check(name, ok, said); };

const reads = async (theme: string, lang: string, screen: string, viewport: { width: number; height: number }) => {
  const zh = lang !== "en", page = await browser.newPage({ viewport });
  await show(page, page1(deck(KINDS.map(([, md]) => md(zh)), zh), theme, lang), "?mode=present");
  await page.waitForTimeout(500); // pictures that arrive late are measured 200 ms after the last one
  for (const [i, [name]] of KINDS.entries()) {
    const at = `${theme} ${lang} ${screen} ${name}`;
    expected += 4;
    await page.evaluate((n) => window.webdeck.go(n), i + 2);
    const seen = new Set<string>(); let now = await readable(page), last = now, presses = 0;
    says(`${at}: says there is more`, now.below);
    while (now.index === i + 2 && presses < 60) { now.seen.forEach((x) => seen.add(x)); last = now; await page.keyboard.press("PageDown"); presses++; now = await readable(page); }
    const missed = last.all.filter((x) => !seen.has(x));
    says(`${at}: every line can be read`, name === "both" ? missed.every((x) => x.includes("const quote")) : !missed.length, missed.slice(0, 4));
    says(`${at}: at the end nothing is said to be below, and the next press turns the page`, !last.below && now.index === i + 3, { below: last.below, index: now.index, presses });
    says(`${at}: at the end the last line stands clear`, last.picture ? last.picture.reached <= 0 : last.seen.includes(last.all.at(-1)!), last.all.at(-1));
  }
  await page.close();
};

// what fits is as it was: the same presses and, to the pixel, the same picture
const same = async (theme: string) => {
  const html = build(deck([...FITS(false), LONG[6][1](false).split("\n").slice(0, 8).join("\n")], false), theme, "en"), shots: Buffer[][] = [];
  for (const h of [before(html), html]) for (const viewport of [SCREENS.desktop, SCREENS.phone]) {
    const page = await browser.newPage({ viewport }), got: Buffer[] = [];
    await show(page, h.replace("</head>", "<style>*,*::before,*::after{transition:none!important}</style></head>"), "?mode=present");
    for (let n = 0; n < 14; n++) { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); got.push(await page.screenshot()); await page.keyboard.press(n < 10 ? "PageDown" : "PageUp"); }
    shots.push(got); await page.close();
  }
  expected += 2;
  for (const v of [0, 1]) { const other = shots[v].findIndex((a, n) => !a.equals(shots[v + 2][n])); says(`${theme} ${v ? "phone" : "desktop"}: what fits looks and turns as before`, other < 0, `press ${other}`); }
};
const jobs = themes.flatMap((theme) => [
  ...(theme === "light" ? ["zh-CN", "en"] : ["en"]).flatMap((lang) => Object.entries(SCREENS).filter(([name]) => !process.env.SCREEN || process.env.SCREEN === name).map(([screen, viewport]) => () => reads(theme, lang, screen, viewport))),
  ...(process.env.OLD || process.env.SCREEN || process.env.ONLY ? [] : [() => same(theme)]),
]);
// two at a time: this machine has two cores
await Promise.all([0, 1].map(async () => { for (let job; (job = jobs.shift()); ) await job(); }));
await browser.close();
done(expected);
