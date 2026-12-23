// Links whose charts were drawn before 84f3ef2: is every number on the axis seen whole, inside the frame?
import { base, check, done, launch, note, plan, seed, shots, slides } from "./lib.mjs";
plan(10);
const look = () => [...document.querySelectorAll(".wd-chart svg")].filter((s) => s.getClientRects().length).flatMap((s) => [...s.querySelectorAll("text")].filter((x) => x.getBoundingClientRect().width).map((x) => {
  const a = x.getBoundingClientRect(); let cut = Math.max(0, -a.left);
  for (let e = s; e && e !== document.body; e = e.parentElement) { const o = getComputedStyle(e).overflowX; if (o !== "visible") { cut = Math.max(cut, e.getBoundingClientRect().left - e.scrollLeft - a.left); if (o === "auto") break; } }
  return { text: x.textContent, axis: x.getAttribute("text-anchor") === "end", cut: Math.round(cut * 10) / 10 };
}));
const b = await launch();
for (const key of ["chart", "chartNoPhone"]) for (const [view, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  const c = await b.newContext({ viewport, reducedMotion: "reduce", locale: "en-US" }), p = await c.newPage();
  await p.goto(`${base}/p/${seed[key].slug}`); const f = await slides(p); await f.evaluate(() => document.fonts.ready.then(() => {})); await p.waitForTimeout(700);
  const all = await f.evaluate(look), bad = all.filter((x) => x.cut > 0.6), whole = all.filter((x) => /^\d{3},?\d{3}$/.test(x.text)), large = all.some((x) => x.axis && x.text === "1,234,567,890");
  check(`${key} on a ${view}: every text of the charts is whole at its start`, f !== p.mainFrame() && whole.length > 0 && (large || view === "phone") && !bad.length, { texts: all.length, "six digits": [...new Set(whole.map((x) => x.text))], axis: [...new Set(all.filter((x) => x.axis).map((x) => x.text))], bad });
  await f.locator(".wd-chart").first().scrollIntoViewIfNeeded(); await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/${key}-${view}.png` });
  const style = (d) => d.evaluate(() => [...document.querySelectorAll("style")].filter((s) => s.textContent.startsWith(".wd-chart svg{overflow:visible")).length);
  if (view === "desktop") check(`${key}: the style for old charts is in the slides' document`, (await style(f)) === 1 && (await style(p.mainFrame())) === 0);
  if (view === "desktop" || key === "chartNoPhone") { // a number of ten digits is there for this
    await f.evaluate(() => { [...document.querySelectorAll("style")].find((s) => s.textContent.startsWith(".wd-chart svg{overflow:visible")).remove(); });
    const cut = (await f.evaluate(look)).filter((x) => x.cut > 0.6); check(`${key} on a ${view}: without that style the same look finds text that is cut`, cut.length > 0, cut);
  }
  await c.close();
}
{ const c = await b.newContext({ viewport: { width: 1366, height: 900 }, reducedMotion: "reduce" }), p = await c.newPage(); await p.goto(`${base}/p/${seed.chart.slug}?mode=present`); const f = await slides(p); await p.waitForTimeout(700); const all = await f.evaluate(look); check("chart presented: every text is whole at its start", all.length > 0 && all.every((x) => x.cut <= 0.6), all.filter((x) => x.cut > 0.6)); await c.close(); }
await done(b);
