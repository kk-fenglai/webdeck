// Temporary: does a reader see two columns first, and do fonts that arrive late change the decision?  late.mts   (needs FONTS=1)
import { build, launch, show, THEMES } from "./lib.mts";
import { data } from "./decks.mts";
import { SHOTS } from "./shots-table.mts";
const md = Object.values(SHOTS).join("\n\n---\n\n"), b = await launch(), jobs = [...THEMES], fill = `\n\n---\n\n${Array.from({ length: 60 }, (_, i) => `## Slide ${i}\n\n- one\n- two\n- three`).join("\n\n---\n\n")}`;
await Promise.all([0, 1, 2].map(async () => { for (let t; (t = jobs.shift()); ) for (const lang of ["zh-CN", "en"]) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await p.addInitScript(() => { const w = window as any; w.__name = (f: any) => f; w.seen = []; const look = () => { const s = [...document.querySelectorAll(".slide.split")]; if (s.length) w.seen.push(s.map((x) => +x.matches(".wd-rows")).join("")); requestAnimationFrame(look); }; requestAnimationFrame(look); });
  await show(p, build(md + fill, t, lang, data)); const first = await p.evaluate(() => (window as any).seen[0]); await p.waitForTimeout(1500);
  const r = await p.evaluate(() => { const l = document.body.classList; return { all: [...new Set((window as any).seen)], fonts: [...document.fonts].filter((f) => f.status === "loaded").length, mode: l.contains("wd-web"), paint: Math.round(performance.getEntriesByName("first-paint")[0]?.startTime ?? -1) }; });
  console.log(`L ${t} ${lang}: first ${first}, then ${r.all.join(" > ")}, ${r.fonts} fonts arrived, first paint ${r.paint} ms`);
  const cost = await p.evaluate(() => { const run = () => { const a = performance.now(); (window as any).webdeck.unfit(); return performance.now() - a; }; const x = Array.from({ length: 9 }, run).sort((a, b) => a - b); return x[4]; }); console.log(`L ${t} ${lang}: measuring 66 slides takes ${cost.toFixed(1)} ms`);
  await p.close();
} }));
await b.close();
