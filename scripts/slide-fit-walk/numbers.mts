// Temporary: numbers behind what was red in run 51892500274.  numbers.mts <engine> <built>
import { build, show } from "./lib.mts";
import { deck, FITS, LONG } from "./decks.mts";
process.env.SHOTS = "1"; const { open, browser } = await import("./studio.mts"); const engine = process.argv[2];
{ // how far the slides that should fit reach
  for (const theme of ["light", "dark", "vault", "vellum"]) { const p = await browser.newPage({ viewport: { width: 1280, height: 720 } }); await show(p, build(deck(FITS(false), false), theme, "en"), "?mode=present"); await p.waitForTimeout(500);
    console.log("fits", theme, JSON.stringify(await p.evaluate(() => ({ unfit: (window as any).webdeck.unfit(), text: [...document.querySelectorAll(".slide")].map((s) => { const r = document.createRange(); let b = 0; for (const t of s.querySelectorAll("td,li,p,pre,h1,h2")) { r.selectNodeContents(t); b = Math.max(b, r.getBoundingClientRect().bottom); } return Math.round(b * 10) / 10; }), font: getComputedStyle(document.querySelector("td")!).fontFamily.slice(0, 80) })))); await p.close(); }
}
for (const theme of ["biennale-yellow", "light"]) for (const [w, h] of [[568, 320], [1280, 720]]) { // the end of long columns
  const p = await browser.newPage({ viewport: { width: w, height: h } }); await show(p, build(deck([LONG[5][1](false)], false), theme, "en"), "?mode=present#/2"); await p.waitForTimeout(600);
  console.log("split", theme, w, JSON.stringify(await p.evaluate(() => { const s = document.querySelector<HTMLElement>(".wd-active")!; s.scrollTop = 1e5; const k = s.getBoundingClientRect().width / 1280, o = s.getBoundingClientRect().top, u = (n: number) => Math.round((n - o) / k + s.scrollTop); const cs = getComputedStyle(s);
    return { tail: getComputedStyle(document.documentElement).getPropertyValue("--wd-tail"), pad: cs.paddingBottom, rows: cs.gridTemplateRows, scrollHeight: s.scrollHeight, top: s.scrollTop, long: s.classList.contains("wd-long"), counter: u(document.querySelector(".wd-counter")!.getBoundingClientRect().top) - s.scrollTop, h2: u(s.querySelector("h2")!.getBoundingClientRect().bottom),
      cols: [...s.querySelectorAll<HTMLElement>(".col")].map((c) => ({ top: u(c.getBoundingClientRect().top), bottom: u(c.getBoundingClientRect().bottom), inner: c.scrollHeight, client: c.clientHeight, row: getComputedStyle(c).gridRow, pad: getComputedStyle(c).padding, self: getComputedStyle(c).alignSelf, last: u([...c.querySelectorAll("li")].at(-1)!.getBoundingClientRect().bottom) })) }; }))); await p.close(); }
{ // a row's text and its cells against the foot, at every swipe
  const p = await browser.newPage({ viewport: { width: 844, height: 390 } }); await show(p, build(deck([FITS(false)[0], LONG[0][1](false)], false), "light", "en"), "?mode=present#/3"); await p.waitForTimeout(600);
  for (let i = 0; i < 6; i++) { const r = await p.evaluate(() => { const s = document.querySelector(".wd-active")!, foot = document.querySelector(".wd-counter")!.getBoundingClientRect().top; return { at: (window as any).webdeck.index, top: Math.round(s.scrollTop), foot, rows: [...s.querySelectorAll("tr")].map((t, i) => { const text = Math.max(...[...t.querySelectorAll("td,th")].map((c) => { const q = document.createRange(); q.selectNodeContents(c); return q.getBoundingClientRect().bottom; })); return [i, Math.round(t.getBoundingClientRect().top), Math.round(text * 10) / 10, Math.round(t.getBoundingClientRect().bottom * 10) / 10]; }).filter((x) => x[1] > -40 && x[1] < innerHeight) }; }); if (r.at !== 3) break; console.log("rows", JSON.stringify(r)); await p.evaluate(() => (window as any).webdeck.next()); await p.waitForTimeout(100); }
  await p.close();
}
for (let n = 0; n < 12; n++) { // how long the button stays on after the end is reached
  const p = await open(deck([FITS(true)[0], LONG[1][1](true)], true), { size: "phone", touch: true }); await p.getByRole("group", { name: "预览模式" }).getByRole("button").first().click(); await p.waitForTimeout(700);
  await p.waitForFunction(() => (document.querySelector("iframe")?.contentWindow as any)?.webdeck?.mode === "present"); await p.waitForTimeout(n % 2 ? 700 : 50);
  const f = p.frames().find((x) => x !== p.mainFrame())!;
  console.log("button", n, JSON.stringify(await f.evaluate(async () => { (window as any).webdeck.go(3); await new Promise((r) => setTimeout(r, 150)); const s = document.querySelector(".wd-active")!, b = document.querySelector(".wd-below")!, log: unknown[] = []; let events = 0; s.addEventListener("scroll", () => { events++; }); s.scrollTop = 1e5; const t = performance.now(); let was: boolean | null = null; while (performance.now() - t < 2500) { const on = b.classList.contains("wd-on"); if (on !== was) { log.push([Math.round(performance.now() - t), on, Math.round(s.scrollTop * 10) / 10, s.scrollHeight - s.clientHeight, events]); was = on; } await new Promise((r) => setTimeout(r, 20)); } return log; }))); await p.close();
}
await browser.close();
