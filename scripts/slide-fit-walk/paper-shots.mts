// Temporary: PDFs for whoever reviews this.  FONTS=1 paper-shots.mts <folder> [theme ...]
import { writeFileSync } from "node:fs";
import { deck, FITS, LONG } from "./decks.mts";
import { before, build, launch, show } from "./lib.mts";
const [out, ...themes] = process.argv.slice(2), b = await launch(), jobs: (() => Promise<void>)[] = [];
const kinds = ["table", "picture", "code", "split"];
for (const theme of themes) for (const zh of [true, false]) for (const old of [true, false]) jobs.push(async () => {
  const md = deck([FITS(zh)[0], ...kinds.map((k) => LONG.find(([n]) => n === k)![1](zh))], zh), html = build(md, theme, zh ? "zh-CN" : "en"), p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await show(p, old ? before(html) : html); await p.waitForTimeout(400);
  writeFileSync(`${out}/${theme}-${zh ? "zh" : "en"}-${old ? "before" : "after"}.pdf`, await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true }));
  if (!old) console.log(theme, zh ? "zh" : "en", JSON.stringify(await p.evaluate(() => (window as any).webdeck.printed)));
  await p.close();
});
await Promise.all([0, 1].map(async () => { for (let j; (j = jobs.shift()); ) await j(); }));
await b.close();
