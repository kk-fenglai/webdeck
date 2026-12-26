// Temporary: long columns with the rule for their rows before and now: how high the columns are, and pictures where they differ.  BEFORE=<commit> OUT=<folder> rule.mts <engine>
import { mkdirSync, writeFileSync } from "node:fs";
import { before, build, differ, launch, show, still, THEMES, type Engine } from "./lib.mts";
import { deck } from "./decks.mts";
const engine = process.argv[2] as Engine, b = await launch(engine), out = process.env.OUT!; mkdirSync(out, { recursive: true });
const li = (n: number) => Array.from({ length: n }, (_, i) => `- Point ${i + 1}: every order is inspected before it leaves the factory`).join("\n");
const CASES = [[2, 14], [14, 2], [14, 14], [3, 7], [3, 8], [8, 8]], md = deck(CASES.map(([l, r]) => `<!-- .class: split -->\n\n## Terms\n\n### Left\n\n${li(l)}\n\n### Right\n\n${li(r)}`), false);
const one = async (theme: string) => {
  const html = build(md, theme, "en"), all: { pic: Buffer; cols: unknown }[][] = [];
  for (const h of [before(html), html]) {
    const p = await b.newPage({ viewport: { width: 1280, height: 720 } }), got: { pic: Buffer; cols: unknown }[] = []; await show(p, h, "?mode=present"); await p.waitForTimeout(400);
    for (let n = 0; n < CASES.length; n++) { await p.evaluate((n) => (window as any).webdeck.go(n), n + 2); await p.waitForTimeout(400);
      for (const end of [false, true]) { if (end) await p.evaluate(() => { document.querySelector(".wd-active")!.scrollTop = 1e5; });
        got.push({ pic: await still(p), cols: await p.evaluate(() => { const s = document.querySelector(".wd-active")!; return { long: s.classList.contains("wd-long"), of: [...s.querySelectorAll(".col")].map((c) => { const r = c.getBoundingClientRect(), x = getComputedStyle(c); return [Math.round(r.top + s.scrollTop), Math.round(r.height), x.backgroundColor === "rgba(0, 0, 0, 0)" ? "" : "background", ["Left", "Right", "Top", "Bottom"].filter((d) => parseFloat((x as any)[`border${d}Width`])).join("+")]; }) }; }) }); } }
    all.push(got); await p.close();
  }
  for (const [i, a] of all[0].entries()) { const now = all[1][i], at = `${theme} ${CASES[i >> 1].join("/")} ${i % 2 ? "end" : "top"}`;
    if (a.pic.equals(now.pic)) { if (!(i % 2)) console.log(`same    ${at} ${JSON.stringify(now.cols)}`); continue; }
    const q = await b.newPage(); console.log(`DIFFERS ${at} ${await differ(q, a.pic, now.pic)}\n   before ${JSON.stringify(a.cols)}\n   now    ${JSON.stringify(now.cols)}`); await q.close();
    for (const [w, x] of [["before", a], ["now", now]] as const) writeFileSync(`${out}/rule-${engine}-${theme}-${CASES[i >> 1].join("-")}-${i % 2 ? "end" : "top"}-${w}.png`, x.pic); }
  if (theme === "biennale-yellow") for (const [w, x] of [["before", all[0]], ["now", all[1]]] as const) for (const k of [0, 1]) writeFileSync(`${out}/rule-${engine}-${theme}-2-14-${k ? "end" : "top"}-${w}.png`, x[k].pic);
};
const jobs = [...THEMES]; await Promise.all([0, 1].map(async () => { for (let t; (t = jobs.shift()); ) await one(t); })); await b.close();
