// Temporary: the PDF of the walk's deck in every theme, read back letter by letter.   paper.mts <folder>
import { writeFileSync } from "node:fs";
import { before, build, check, done, launch, show, THEMES } from "./lib.mts";
import { data, DECK } from "./decks.mts";
import { letters } from "./pdf.mts";
const out = process.argv[2], b = await launch();
for (const [theme, old] of [...THEMES.map((t) => [t, false] as const), ["light", true] as const]) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }), html = build(DECK, theme, "en", data); await show(p, old ? before(html) : html);
  const { foot, middle } = await p.evaluate(() => { const s = document.querySelector<HTMLElement>(".slide")!; return { foot: 720 - (parseFloat(getComputedStyle(s).getPropertyValue("--wd-foot")) || 46), middle: 640 }; });
  const pdf = await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true }), { wrong } = await letters(old ? `${theme}, the runtime before` : theme, pdf, foot, middle);
  if (["light", "vellum"].includes(theme) && !old) writeFileSync(`${out}/${theme}.pdf`, pdf);
  if (old) check("the runtime before is found out", wrong.length > 5, wrong); else check(`${theme}: every letter is on paper, in its column`, !wrong.length, wrong.slice(0, 6));
  await p.close();
}
await b.close(); done(THEMES.length + 1);
