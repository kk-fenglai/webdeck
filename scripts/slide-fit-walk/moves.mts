// Temporary: the other ways to move through a slide that does not fit.  moves.mts [chromium|firefox|webkit]
import type { Page } from "playwright-core";
import { slidesReader } from "@/lib/slides/frame";
import { before, build, check, done, launch, show, type Engine } from "./lib.mts";
import { deck, FITS, LONG, table } from "./decks.mts";

const engine = (process.argv[2] ?? "chromium") as Engine, browser = await launch(engine);
const T = `## Prices\n\n${table(12, false)}`, MD = deck([FITS(false)[0], T], false);
const state = (p: Page) => p.evaluate(() => { const s = document.querySelector(".wd-active")!; return { index: (window as any).webdeck.index as number, top: Math.round(s.scrollTop), max: s.scrollHeight - s.clientHeight, below: !!document.querySelector(".wd-below.wd-on") }; });
const open = async (md = MD, o: object = {}, theme = "light", old = false) => { const p = await browser.newPage({ viewport: { width: 1366, height: 900 }, ...o }); const h = build(md, theme, "en"); await show(p, old ? before(h) : h, "?mode=present#/3"); return p; };
const says = check;

const jobs: (() => Promise<void>)[] = [
  async () => {
    const p = await open(), a = await state(p);
    await p.keyboard.press("ArrowRight"); const b = await state(p);
    says("a key scrolls first", b.index === 3 && b.top > a.top, [a, b]);
    await p.keyboard.press("PageUp"); const c = await state(p);
    says("and the other way back up", c.index === 3 && c.top < b.top, c);
    while ((await state(p)).top) await p.keyboard.press("ArrowLeft");
    await p.keyboard.press("ArrowLeft"); says("from the top it turns back", (await state(p)).index === 2);
    await p.keyboard.press("End"); await p.keyboard.press("PageUp"); says("coming back, the slide shows its top", (await state(p)).index === 3 && (await state(p)).top === 0, await state(p));
    await p.mouse.click(900, 450); says("a click scrolls first", (await state(p)).index === 3 && (await state(p)).top > 0);
    await p.mouse.click(100, 450); says("a click on the left goes back up", (await state(p)).index === 3 && (await state(p)).top === 0, await state(p));
    await p.mouse.wheel(0, 200); await p.waitForTimeout(400); says("the wheel scrolls and turns no page", (await state(p)).index === 3 && (await state(p)).top > 0);
    for (let i = 0; i < 12; i++) await p.mouse.wheel(0, 400); await p.waitForTimeout(400);
    const e = await state(p); says("at the end of the wheel the page stays, and nothing is said to be below", e.index === 3 && e.top >= e.max - 2 && !e.below, e);
    await p.close();
  },
  async () => {
    const p = await open(), b = p.locator(".wd-below"); says("the button says so", (await b.innerText()) === "More below ↓", await b.innerText());
    const seen = [(await state(p)).top]; await b.click(); seen.push((await state(p)).top); await p.keyboard.press("Space"); seen.push((await state(p)).top);
    const q = await open(); for (let i = 0; i < 2; i++) await q.keyboard.press("PageDown");
    says("pressed, it goes on, and the space bar after it goes on once", seen[0] === 0 && seen[1] > 0 && seen[2] === (await state(q)).top && (await state(p)).index === 3, [seen, await state(q)]);
    await p.close(); await q.close();
  },
  async () => {
    const p = await open(); await p.keyboard.press("PageDown");
    // WebKit may report the new size a second late: go on once the page has heard of it, not after a fixed wait.
    await p.evaluate(() => { addEventListener("resize", () => requestAnimationFrame(() => { (window as any).turned = innerHeight; })); });
    await p.setViewportSize({ width: 844, height: 390 }); await p.waitForFunction(() => (window as any).turned === 390, null, { timeout: 10000 }); await p.waitForTimeout(200);
    for (let i = 0; i < 9 && (await state(p)).top < (await state(p)).max - 2; i++) await p.keyboard.press("PageDown");
    const gap = await p.evaluate(() => { const td = [...document.querySelectorAll(".wd-active td")].at(-1)!, r = document.createRange(); r.selectNodeContents(td); return document.querySelector(".wd-counter")!.getBoundingClientRect().top - r.getBoundingClientRect().bottom; });
    says("a phone turned while presenting: the last line stands clear of the page number", gap >= -1, gap);
    await p.keyboard.press("m"); says("back to the web page", await p.evaluate(() => (window as any).webdeck.mode === "web" && !document.querySelector(".wd-below.wd-on") && document.documentElement.scrollWidth <= innerWidth)); await p.close();
  },
  async () => {
    const p = await open(); await p.keyboard.press("PageDown"); const at = (await state(p)).top;
    await p.evaluate(() => dispatchEvent(new Event("beforeprint"))); const during = (await state(p)).top; await p.evaluate(() => dispatchEvent(new Event("afterprint")));
    says("printing starts at the top of the slide and leaves it where it was", at > 0 && during === 0 && (await state(p)).top === at, [at, during, (await state(p)).top]); await p.close();
  },
  async () => {
    // the page a reader gets: the slides in a sandboxed frame
    const html = slidesReader({ html: build(MD, "light", "en"), lang: "en", title: "x", langs: ["en"], end: "", head: "" });
    const p = await browser.newPage({ viewport: { width: 1366, height: 900 } }); await show(p, html, "?mode=present#/3"); await p.waitForTimeout(500);
    const f = p.frames()[1], top = () => f.evaluate(() => [(window as any).webdeck.index, document.querySelector(".wd-active")!.scrollTop]);
    await p.keyboard.press("PageDown"); const a = await top(); for (let i = 0; i < 8 && (await top())[0] === 3; i++) await p.keyboard.press("PageDown");
    says("in the public page a key scrolls first, then turns", a[0] === 3 && a[1] > 0 && (await top())[0] === 4, [a, await top()]); await p.close();
  },
  async () => {
    const p = await open(deck([LONG[6][1](false)], false).replaceAll("inspected", "looked at")); await p.evaluate(() => (window as any).webdeck.go(2));
    let bad = 0, shown = 0;
    for (let i = 0; i < 40 && (await state(p)).index === 2; i++) { await p.keyboard.press("PageDown"); const r = await p.evaluate(() => { const s = [...document.querySelectorAll(".wd-active .wd-shown")], e = s.at(-1)?.getBoundingClientRect(), c = document.querySelector(".wd-counter")!.getBoundingClientRect(); return { n: s.length, ok: !e || (e.top > 0 && e.bottom <= c.bottom) }; }); if ((await state(p)).index === 2) { if (r.n > shown && !r.ok) bad++; if (r.n === shown && shown === 16) continue; shown = r.n; } }
    says("each point that appears is on the screen when it does", !bad && shown === 16, [bad, shown]); await p.close();
  },
  async () => {
    // two screens of text, then points that appear one by one: no press may jump over the text
    const p = await open(deck([`<!-- steps -->\n\n## Prices\n\n${"Every order is inspected before it leaves the factory. ".repeat(60)}\n\n- one\n- two`], false)); await p.evaluate(() => (window as any).webdeck.go(2));
    const early = await p.evaluate(async () => { const w = (window as any).webdeck, s = document.querySelector(".wd-active")!; let bad = 0; for (let i = 0; i < 12 && w.index === 2; i++) { w.next(); const e = [...s.querySelectorAll(".wd-shown")].at(-1)?.getBoundingClientRect(); if (w.index === 2 && e && e.bottom > innerHeight) bad++; } return [bad, w.index]; });
    says("a point below two screens of text appears only once it is on the screen", early[0] === 0 && early[1] === 3, early); await p.close();
  },
  async () => {
    // on the old slide this box was squeezed and hid its last line; everything is above the foot, so it must simply show
    const p = await open(deck([`## Prices\n\n${"```\n" + Array.from({ length: 11 }, (_, i) => `line ${i}`).join("\n") + "\n```"}\n\nLast words`], false)); await p.evaluate(() => (window as any).webdeck.go(2));
    const got = await p.evaluate(() => { const e = document.querySelector(".wd-active pre")!; return [e.scrollHeight - e.clientHeight, (window as any).webdeck.unfit().length]; });
    says("a code box that just fits is not squeezed", got[0] <= 1 && got[1] === 0, got); await p.close();
  },
];
if (engine === "chromium") jobs.push(async () => {
  const p = await open(MD, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), cdp = await p.context().newCDPSession(p);
  const swipe = async (x: number, y: number, dx: number, dy: number) => { await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx * i / 8, y: y + dy * i / 8 }] }); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await p.waitForTimeout(700); };
  await swipe(200, 500, 0, -60); const a = await state(p); says("on a phone, up scrolls", a.index === 3 && a.top > 0, a);
  await swipe(200, 500, -50, -70); says("up and a little aside turns no page", (await state(p)).index === 3, await state(p));
  while ((await state(p)).top < (await state(p)).max - 2) await swipe(200, 500, 0, -120);
  await swipe(200, 500, -50, -70); says("also at the end of the slide", (await state(p)).index === 3, await state(p));
  for (let i = 0; i < 4; i++) await swipe(200, 420, 0, 100);
  await swipe(200, 420, 0, 160); await swipe(200, 420, 0, 160);
  const before = await state(p); await swipe(300, 430, -120, 0); const b = await state(p); says("to the left goes on in the slide first", b.index === 3 && b.top > before.top, [before, b]);
  for (let i = 0; i < 8 && (await state(p)).index === 3; i++) await swipe(300, 430, -120, 0); says("and then turns the page", (await state(p)).index === 4);
  await p.close();
}, async () => {
  // slides that fit: the same file as before
  const md = deck(FITS(false), false);
  const file = async (old: boolean, mode: "present" | "read") => {
    const p = await open(md, {}, "emerald-editorial", old); await p.evaluate((m) => (window as any).webdeck.setMode(m), mode); await p.waitForTimeout(500);
    // the same browser writes the same file but for the time it was made
    const pdf = (await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true })).toString("latin1"); await p.close();
    return { pages: pdf.match(/\/Type\s*\/Page\b/g)?.length, body: pdf.replace(/\/(Creation|Mod)Date \([^)]*\)/g, "") };
  };
  for (const mode of ["present", "read"] as const) { const a = await file(true, mode), b = await file(false, mode); says(`printed from ${mode}, slides that fit are as before to the byte`, a.pages === 6 && a.body === b.body, [a.pages, b.pages, a.body.length, b.body.length]); }
  // printed for real, halfway down a long slide
  const p = await open(); await p.keyboard.press("PageDown"); await p.waitForTimeout(400);
  const all = () => p.evaluate(() => [(window as any).webdeck.index, (window as any).webdeck.mode, (window as any).webdeck.total, document.querySelector(".wd-active")!.scrollTop, document.querySelectorAll(".wd-page").length].join()), a = await all(), shot = await p.screenshot();
  const pages = (await p.pdf({ width: "1280px", height: "720px", preferCSSPageSize: true })).toString("latin1").match(/\/Type\s*\/Page\b/g)?.length;
  await p.waitForTimeout(400);
  says("printed while presenting, there are further pages, and the reader is where they were", pages! > 4 && !a.includes(",0,0") && a === await all() && shot.equals(await p.screenshot()), [pages, a, await all()]); await p.close();
});
await Promise.all([0, 1].map(async () => { for (let j; (j = jobs.shift()); ) await j(); }));
await browser.close();
done(engine === "chromium" ? 25 : 17);
