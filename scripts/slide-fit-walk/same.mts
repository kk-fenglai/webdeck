// Temporary: decks from which nothing wide moves give the same PDF, to the byte, as with the runtime of the commit BEFORE.
import { before, build, launch, show, THEMES } from "./lib.mts";
import { deck, FITS, LONG } from "./decks.mts";
const split = (zh: boolean) => LONG.find(([n]) => n === "split")![1](zh), dots = (n: number, zh: boolean) => Array.from({ length: n }, (_, i) => (zh ? `- 第 ${i + 1} 条：交货以前先做一次出厂检验` : `- Point ${i + 1}: every order is inspected before it leaves the factory`)).join("\n");
const cols = (l: number, r: number, zh: boolean) => `<!-- .class: split -->\n\n## T\n\n### A\n\n${dots(l, zh)}\n\n### B\n\n${dots(r, zh)}`;
const kinds: [string, (zh: boolean) => string[]][] = [["fits", FITS], ["columns", (zh) => [split(zh), cols(18, 3, zh), cols(16, 24, zh), cols(30, 30, zh)]], ["others", (zh) => LONG.filter(([n]) => n !== "split").map(([, f]) => f(zh))]];
const b = await launch(), jobs = THEMES.flatMap((t) => kinds.map((k) => [t, ...k] as const)); let same = 0, pages = 0; const all = jobs.length;
await Promise.all([0, 1].map(async () => { for (let j; (j = jobs.shift()); ) {
  const zh = j[0].length % 2 === 0, html = build(deck(j[2](zh), zh), j[0], zh ? "zh-CN" : "en"), out: string[] = [];
  for (const h of [before(html), html]) { const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await show(p, h); const f = await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true }); out.push(f.toString("latin1").replace(/\/(Creation|Mod)Date \([^)]*\)/g, "")); await p.close(); }
  if (out[0] === out[1]) same++; else console.log("DIFFERS", j[0], j[1]);
  pages += out[1].split("/Type /Page\n").length - 1;
} }));
await b.close(); console.log(`${same} of ${all} files the same, ${pages} pages`);
