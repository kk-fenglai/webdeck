// Temporary: long slides, presented for real, look the same to the pixel as at the commit BEFORE names, at every press.  BEFORE=<commit> unchanged.mts
import { before, build, changed, check, done, launch, show, still } from "./lib.mts";
import { deck, LONG } from "./decks.mts";
const b = await launch(), md = deck(LONG.map(([, f]) => f(false)), false), jobs: (() => Promise<void>)[] = [];
for (const theme of (process.argv[2] ? [process.argv[2]] : ["light", "vellum", "emerald-editorial", "cobalt-grid"])) for (const viewport of [{ width: 1366, height: 900 }, { width: 390, height: 844 }]) jobs.push(async () => {
  const html = build(md, theme, "en").replace("</head>", "<style>*,*::before,*::after{transition:none!important}</style></head>");
  const said = await changed(async (old) => {
    const p = await b.newPage({ viewport }), got: Buffer[] = []; await show(p, old ? before(html) : html, "?mode=present"); await p.waitForTimeout(500);
    for (let n = 0; n < LONG.length; n++) { await p.evaluate((n) => (window as any).webdeck.go(n), n + 2); for (let k = 0; k < 3; k++) { got.push(await still(p)); await p.keyboard.press("PageDown"); } }
    await p.close(); return got;
  }, () => b.newPage());
  check(`${theme} ${viewport.width}: long slides look as before`, !said, said);
});
await Promise.all([0, 1].map(async () => { for (let j; (j = jobs.shift()); ) await j(); }));
await b.close(); done(process.argv[2] ? 2 : 8);
