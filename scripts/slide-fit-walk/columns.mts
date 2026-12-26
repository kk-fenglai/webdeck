// Temporary: long columns under a title, in every theme and both languages, and columns that fit against the commit BEFORE.  columns.mts [chromium|firefox|webkit] [theme ...]
import { before, build, changed, check, done, launch, show, still, THEMES, type Engine } from "./lib.mts";
import { deck } from "./decks.mts";
const [engine = "chromium", ...only] = process.argv.slice(2), themes = only.length ? only : THEMES, b = await launch(engine as Engine);
const li = (n: number, zh: boolean) => Array.from({ length: n }, (_, i) => (zh ? `- 第 ${i + 1} 条：交货以前先做一次出厂检验` : `- Point ${i + 1}: every order is inspected before it leaves the factory`)).join("\n");
const split = (t: string, l: number, r: number, zh: boolean) => `<!-- .class: split -->\n\n## ${t}\n\n### ${zh ? "左栏" : "Left"}\n\n${li(l, zh)}\n\n### ${zh ? "右栏" : "Right"}\n\n${li(r, zh)}`;
const T = (zh: boolean) => (zh ? ["条款", "三个系列的价格和交期，以及双方约定的付款方式、包装要求、检验标准和售后服务的全部条款说明"] : ["Terms", "What is agreed for the three series, with the prices and the lead times that belong to each of them"]);
const jobs = themes.flatMap((theme) => [true, false].map((zh) => async () => {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await show(p, build(deck([[14, 2], [2, 14], [14, 14]].flatMap(([l, r]) => T(zh).map((t) => split(t, l, r, zh))), zh), theme, zh ? "zh-CN" : "en"), "?mode=present"); await p.waitForTimeout(400);
  const got = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>(".slide.split")].map((s) => { const r = document.createRange(), h = s.querySelector("h2")!; r.selectNodeContents(h); const t = [...r.getClientRects()], cols = [...s.querySelectorAll(".col")].map((c) => { const q = document.createRange(); q.selectNodeContents(c.querySelector("h3")!); return q.getBoundingClientRect().top; }); return { long: s.classList.contains("wd-long"), lines: new Set(t.map((x) => Math.round(x.top))).size, gap: Math.min(...cols.filter((_, i) => !(getComputedStyle(s.querySelectorAll(".col")[i]).gridRowStart === "1")).map((c) => c - h.getBoundingClientRect().bottom)) }; }));
  got.forEach((g, i) => check(`${theme} ${zh ? "zh" : "en"} ${["left", "right", "both"][i >> 1]}, title ${i % 2 + 1}: the columns start below the title`, g.long && g.gap >= 0 && (i % 2 === 0 || g.lines >= 2), g));
  // scrolled to the end, the last line of each column is above the page number
  const ends = await p.evaluate(async () => { const out: number[] = []; for (let n = 2; n <= 7; n++) { (window as any).webdeck.go(n); await new Promise((r) => setTimeout(r, 60)); const s = document.querySelector(".wd-active")!; s.scrollTop = 1e5; out.push(Math.round(document.querySelector(".wd-counter")!.getBoundingClientRect().top - Math.max(...[...s.querySelectorAll("li")].map((e) => { const q = document.createRange(); q.selectNodeContents(e); return q.getBoundingClientRect().bottom; })))); } return out; });
  check(`${theme} ${zh ? "zh" : "en"}: at the end every column has ended above the page number`, ends.every((e) => e >= -1), ends);
  await p.close();
  const said = await changed(async (old) => { const shots: Buffer[] = [], q = await b.newPage({ viewport: { width: 1280, height: 720 } }), html = build(deck([split(T(zh)[0], 3, 2, zh), split(T(zh)[1], 1, 2, zh)], zh), theme, zh ? "zh-CN" : "en"); await show(q, old ? before(html) : html, "?mode=present"); for (const n of [2, 3]) { await q.evaluate((n) => (window as any).webdeck.go(n), n); await q.waitForTimeout(350); shots.push(await still(q)); } await q.close(); return shots; }, () => b.newPage());
  check(`${theme} ${zh ? "zh" : "en"}: columns that fit look as before`, !said, said);
}));
const all = jobs.length * 8;
await Promise.all([0, 1, 2].map(async () => { for (let j; (j = jobs.shift()); ) await j(); }));
if (process.env.OUT) for (const theme of ["emerald-editorial", "vellum"]) for (const old of [true, false]) {
  const p = await b.newPage({ viewport: { width: 1366, height: 900 } }), html = build(deck([split(T(true)[1], 14, 14, true)], true), theme, "zh-CN");
  await show(p, old ? before(html) : html, "?mode=present#/2"); await p.waitForTimeout(500); await p.screenshot({ path: `${process.env.OUT}/present-split-${theme}-zh-desktop-${old ? "before" : "after"}.png` }); await p.close();
}
await b.close(); done(all);
