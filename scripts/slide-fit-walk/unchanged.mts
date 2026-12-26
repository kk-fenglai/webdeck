// Temporary: long slides, presented for real, look the same to the pixel as at the commit BEFORE names, at every press.  BEFORE=<commit> unchanged.mts
import { before, build, check, differ, done, launch, show, still } from "./lib.mts";
import { deck, LONG } from "./decks.mts";
const b = await launch(), md = deck(LONG.map(([, f]) => f(false)), false), jobs: (() => Promise<void>)[] = [];
for (const theme of ["light", "vellum", "emerald-editorial", "cobalt-grid"]) for (const viewport of [{ width: 1366, height: 900 }, { width: 390, height: 844 }]) jobs.push(async () => {
  const html = build(md, theme, "en").replace("</head>", "<style>*,*::before,*::after{transition:none!important}</style></head>"), all: Buffer[][] = [];
  for (const h of [before(html), html]) {
    const p = await b.newPage({ viewport }), got: Buffer[] = []; await show(p, h, "?mode=present"); await p.waitForTimeout(500);
    for (let n = 0; n < LONG.length; n++) { await p.evaluate((n) => (window as any).webdeck.go(n), n + 2); for (let k = 0; k < 3; k++) { got.push(await still(p)); await p.keyboard.press("PageDown"); } }
    all.push(got); await p.close();
  }
  const other = all[0].findIndex((a, i) => !a.equals(all[1][i])); let said = "";
  if (other >= 0) { const p = await b.newPage(); said = `picture ${other} of ${all[0].length}: ${await differ(p, all[0][other], all[1][other])}`; await p.close(); }
  check(`${theme} ${viewport.width}: long slides look as before`, other < 0, said);
});
await Promise.all([0, 1].map(async () => { for (let j; (j = jobs.shift()); ) await j(); }));
await b.close(); done(8);
