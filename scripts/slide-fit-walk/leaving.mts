// Temporary: columns from which something wide goes on to the next page. What stays has to keep its lines.
//   leaving.mts <folder or -> [theme ...]
import { writeFileSync } from "node:fs";
import type { DeckData } from "../../packages/deck/src/index.ts";
import { build, launch, show, THEMES } from "./lib.mts";
const [out, ...only] = process.argv.slice(2), themes = only.length ? only : THEMES;
const values = Object.fromEntries([1, 2, 3, 4].map((i) => [`v${i}`, { key: `v${i}`, label: "x", value: i * 900, source: null, edited: null }]));
const data = { values, charts: { bar: { key: "bar", type: "bar", title: "Orders", categories: ["Q1", "Q2", "Q3", "Q4"], series: [{ name: "2026", valueKeys: ["v1", "v2", "v3", "v4"] }] } } } as unknown as DeckData;
const url = (i: number, long = false) => `https://www.example.com/item${i}/anodised_aluminium_HX${long ? "/specification_sheet_final_version_of_the_year_2027.pdf" : ""}`;
const wide: Record<string, string> = {
  table: `| Model | Price in dollars | Lead time | Finish of the surface | Certificate |\n|---|---|---|---|---|\n${[0, 1, 2, 3, 4].map((i) => `| HX-200-${i}00-ANODISED | US$1.2${i} | 25 | Electropolished | ISO-9001-2015 |`).join("\n")}`,
  picture: `![](http://pic/900x400)`,
  chart: `{{chart:bar}}`,
  code: `\`\`\`\nconst order = await client.orders.create({ model: "HX-200", quantity: 1000 });\nlast\n\`\`\``,
  address: `- ${url(9, true)}`,
};
const text = (n: number) => Array.from({ length: n }, (_, i) => `- Point ${i + 1}: every order is inspected before it leaves`).join("\n");
const links = (n: number) => Array.from({ length: n }, (_, i) => `- ${url(i)}`).join("\n");
const cases: { name: string; md: string }[] = [];
for (const [kind, w] of Object.entries(wide)) for (const n of [5, 7, 9, 11]) for (const [how, a, b] of [["same", `${text(n)}\n\n${w}`, text(2)], ["other", text(n), `${text(n)}\n\n${w}`], ["links", links(n), `${text(n)}\n\n${w}`]]) cases.push({ name: `${kind} ${how} ${n}`, md: `<!-- .class: split -->\n\n## T\n\n### A\n\n${a}\n\n### B\n\n${b}` });
const b = await launch(), said: Record<string, string[]> = {}, jobs = [...themes];
await Promise.all([0, 1].map(async () => { for (let theme; (theme = jobs.shift()); ) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await p.addInitScript("window.__name = (f) => f");
  await show(p, build(cases.map((c) => c.md).join("\n\n---\n\n"), theme, "en", data));
  await p.emulateMedia({ media: "print" });
  const got = await p.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>(".slide")], cols = (s: Element) => [...s.querySelectorAll<HTMLElement>(":scope > .col")].map((c) => Math.round(c.offsetWidth)), was = all.map(cols);
    dispatchEvent(new Event("beforeprint"));
    return all.map((s, i) => {
      const pages = [...document.querySelectorAll<HTMLElement>(".slide")].filter((x) => x.offsetHeight && x.dataset.index === s.dataset.index), g = document.createRange();
      return { was: was[i], pages: pages.map((x) => { const box = x.getBoundingClientRect(), foot = 720 - (parseFloat(getComputedStyle(x).getPropertyValue("--wd-foot")) || 46), w = document.createTreeWalker(x, 4); let end = 0, side = 0;
        for (let n: any; (n = w.nextNode()); ) if (n.data.trim() && !n.parentElement.closest(".notes,svg")) { g.selectNodeContents(n); for (const r of g.getClientRects()) { if (r.right > box.right + 1) side = 1; end = Math.max(end, r.bottom - box.top); } }
        return { cols: cols(x), end: Math.round(end), low: end > foot + 1, side, text: x.textContent!.length }; }) };
    });
  });
  got.forEach((g, i) => { const low = g.pages.filter((x) => x.low), other = g.pages.some((x) => x.cols.some((c, k) => Math.abs(c - g.was[k]) > 1)); if (low.length || other) (said[cases[i].name] ??= []).push(`${theme}${low.length ? ` LOW ${low.map((l) => l.end)}` : ""} ${g.was}>${g.pages.map((x) => x.cols).join(">")}`); });
  if (out !== "-") writeFileSync(`${out}/${theme}.json`, JSON.stringify(got.map((g, i) => ({ name: cases[i].name, ...g }))));
  await p.close();
} }));
await b.close(); if (Object.values(said).flat().some((s) => s.includes("LOW"))) process.exitCode = 1;
for (const kind of Object.keys(wide)) for (const how of ["same", "other", "links"]) {
  const mine = Object.entries(said).filter(([n]) => n.startsWith(`${kind} ${how}`)).flatMap(([n, l]) => l.map((x) => `${n.split(" ")[2]} ${x}`)), low = mine.filter((x) => x.includes("LOW"));
  console.log(`${kind} ${how}: other widths ${new Set(mine.map((x) => x.split(" ")[1])).size} themes, too low ${new Set(low.map((x) => x.split(" ")[1])).size} themes`, low[0] ?? mine[0] ?? "");
}
