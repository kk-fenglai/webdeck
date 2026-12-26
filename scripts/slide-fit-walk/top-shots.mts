// Temporary: pictures of the centred slides whose title was cut off, and of the code hidden in a column, before and after.  FONTS=1 BEFORE=1c5a449 top-shots.mts <folder> [folder build.mjs wrote]
import { writeFileSync } from "node:fs";
import { before, build, launch, show } from "./lib.mts";
const [out, built] = process.argv.slice(2), LINES = ["model: HX-200", "finish: anodised", "port: Ningbo", "terms: FOB", "deposit: 30%", "balance: 70%", "lead time: 25 days", "carton: 50 pcs", "pallet: 800 pcs", "inspection: AQL 2.5", "certificate: ISO 9001", "valid until: 2027-03-31", "contact: sales", "currency: USD"];
const code = (n: number, p = "") => ["```", ...LINES.slice(0, n), "```"].map((l) => p + l).join("\n");
const centre = (n: number) => `<!-- .class: center -->\n\n## What we agreed\n\n> The order in one place\n>\n${code(n, "> ")}`, column = (n: number) => `<!-- .class: split -->\n\n## What we agreed\n\n### The part\n\n![](http://pic/900x360)\n\n${code(n)}\n\n### Next\n\n- Sample first\n- Then the order`;
const b = await launch();
if (!built) for (const [name, theme, md] of [["centred", "cobalt-grid", centre], ["centred", "biennale-yellow", centre], ["centred", "cartesian", centre], ["centred", "blue-professional", centre], ["columns", "vellum", column]] as const) {
  const html = build(Array.from({ length: 14 }, (_, i) => md(i + 1)).join("\n\n---\n\n"), theme, "en"), old = before(html);
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await show(p, old, "?mode=present"); await p.waitForTimeout(800);
  // the slide on which most is lost although it was said to fit
  const n = name === "centred" ? await p.evaluate(() => { const long = (window as any).webdeck.unfit().map((u: any) => u.slide); return [...document.querySelectorAll(".slide")].map((s, i) => ({ i: i + 1, top: s.querySelector("h2")!.getBoundingClientRect().top - s.getBoundingClientRect().top })).filter((x) => !long.includes(x.i)).sort((a, b) => a.top - b.top)[0]; }).then((x) => (console.log(theme, Math.round(x.top)), x.i))
    : await (async () => { await p.emulateMedia({ media: "print" }); const n = await p.evaluate(() => { dispatchEvent(new Event("beforeprint")); const lost = [...document.querySelectorAll<HTMLElement>(".slide")].filter((s) => s.offsetHeight && s.querySelector("pre")).map((s) => { const e = s.querySelector("pre")!, g = document.createRange(); g.selectNodeContents(e); return { i: +s.dataset.index!, by: g.getBoundingClientRect().bottom - e.getBoundingClientRect().bottom }; }).sort((a, b) => b.by - a.by)[0]; dispatchEvent(new Event("afterprint")); return lost.i; }); await p.emulateMedia({ media: null }); return n; })();
  await p.close(); console.log(name, theme, n);
  const one = build(md(n), theme, "en");
  for (const [when, h] of [["before", before(one)], ["after", one]] as const) {
    const q = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await show(q, h, "?mode=present"); await q.waitForTimeout(900);
    await q.screenshot({ path: `${out}/present-${name}-${theme}-${when}.png` });
    if (name === "centred" && when === "after") { for (let i = 0; i < 6; i++) await q.keyboard.press("PageDown"); await q.waitForTimeout(500); await q.screenshot({ path: `${out}/present-${name}-${theme}-after-end.png` }); }
    await q.close(); const r = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await show(r, h); await r.waitForTimeout(500);
    writeFileSync(`${out}/pdf-${name}-${theme}-${when}.pdf`, await r.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true })); await r.emulateMedia({ media: "print" }); await r.evaluate(() => dispatchEvent(new Event("beforeprint"))); let k = 0;
    for (const e of await r.$$(".slide")) if (await e.evaluate((x) => (x as HTMLElement).offsetHeight)) await e.screenshot({ path: `${out}/sheet-${name}-${theme}-${when}-${++k}.png` });
    await r.close();
  }
}
await b.close();
if (built) {
  process.env.SHOTS = "1"; process.argv[2] = "chromium"; process.argv[3] = built;
  const { open, note, said, browser } = await import("./studio.mts"), { deck, FITS } = await import("./decks.mts");
  const p = await open(deck([FITS(false)[0], centre(9)], false), { lang: "en", size: "desktop", theme: "cobalt-grid" }); await said(p); await note(p).getByRole("button").click(); await p.mouse.move(5, 500); await p.waitForTimeout(1500);
  await p.screenshot({ path: `${out}/studio-centred-cobalt-grid.png` }); await browser.close();
}
