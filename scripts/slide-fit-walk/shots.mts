// Temporary: the pictures for whoever reviews this.  FONTS=1 shots.mts present|studio <folder> [folder build.mjs wrote]
import { deck, FITS, LONG, table, WIDE } from "./decks.mts";
import { before, build, launch, show } from "./lib.mts";
const [what, out, built] = process.argv.slice(2);
const rows = (zh: boolean) => LONG[0][1](zh), DESK = { width: 1366, height: 900 }, PHONE = { width: 390, height: 844 };
if (what === "present") {
  const b = await launch(), jobs: (() => Promise<void>)[] = [];
  const one = (name: string, md: string, theme: string, zh: boolean, viewport: typeof DESK, old = false) => async () => {
    const p = await b.newPage({ viewport }), html = build(deck([md], zh), theme, zh ? "zh-CN" : "en"); await show(p, old ? before(html) : html, "?mode=present#/2"); await p.waitForTimeout(500);
    const size = viewport === DESK ? "desktop" : "phone", shot = (s: string) => p.screenshot({ path: `${out}/present-${name}-${theme}-${zh ? "zh" : "en"}-${size}-${s}.png` });
    if (old) await shot("1-before"); else { await shot("2-after"); await p.keyboard.press("PageDown"); await shot("3-one-press"); for (let i = 0; i < 9 && await p.locator(".wd-below.wd-on").count(); i++) await p.keyboard.press("PageDown"); await shot("4-end"); }
    await p.close();
  };
  for (const theme of ["light", "emerald-editorial", "vellum", "cobalt-grid"]) for (const zh of [true, false]) for (const v of [DESK, PHONE]) jobs.push(one("table", rows(zh), theme, zh, v, true), one("table", rows(zh), theme, zh, v));
  for (const zh of [true, false]) jobs.push(one("list", LONG[1][1](zh), "monochrome", zh, DESK), one("picture", LONG[7][1](zh), "light", zh, DESK));
  await Promise.all([0, 1].map(async () => { for (let j; (j = jobs.shift()); ) await j(); }));
  await b.close();
} else {
  process.env.SHOTS = "1"; process.argv[2] = "chromium"; process.argv[3] = built;
  const { open, note, said, exportPdf, browser } = await import("./studio.mts");
  const T = (zh: boolean) => `## ${zh ? "三个系列的价格和交期" : "Prices and lead times"}\n\n${table(12, zh)}`, jobs: (() => Promise<void>)[] = [];
  const cases: [string, (zh: boolean) => string[]][] = [["one", (zh) => [FITS(zh)[0], T(zh)]], ["several", (zh) => [T(zh), LONG[7][1](zh), WIDE(zh), LONG[8][1](zh)]], ["wide", (zh) => [WIDE(zh)]], ["both", (zh) => [LONG[8][1](zh)]], ["picture", (zh) => [LONG[7][1](zh)]]];
  const themes = { one: ["light", "emerald-editorial", "vellum", "cobalt-grid"] } as Record<string, string[]>;
  for (const [name, md] of cases) for (const zh of [true, false]) for (const size of ["desktop", "phone"] as const) for (const theme of themes[name] ?? ["light"]) jobs.push(async () => {
    const p = await open(deck(md(zh), zh), { lang: zh ? "zh" : "en", size, theme }); await said(p);
    if (name === "several") { await p.mouse.move(5, 500); await p.screenshot({ path: `${out}/studio-several-closed-${theme}-${zh ? "zh" : "en"}-${size}.png` }); }
    if (name === "several") await note(p).getByRole("button").first().click(); else await note(p).getByRole("button").click();
    await p.mouse.move(5, 500); await p.waitForTimeout(name === "several" ? 200 : 1300);
    await p.screenshot({ path: `${out}/studio-${name}-${theme}-${zh ? "zh" : "en"}-${size}.png` }); await p.close();
  });
  for (const zh of [true, false]) for (const size of ["desktop", "phone"] as const) for (const theme of themes.one) jobs.push(async () => {
    const p = await open(deck([FITS(zh)[0], T(zh)], zh), { lang: zh ? "zh" : "en", size, theme, continued: "3" }); await said(p); await exportPdf(p, zh); await p.mouse.move(5, 500);
    await p.screenshot({ path: `${out}/exported-one-${theme}-${zh ? "zh" : "en"}-${size}.png` }); await p.close();
  });
  await Promise.all([0, 1].map(async () => { for (let j; (j = jobs.shift()); ) await j(); }));
  await browser.close();
}
