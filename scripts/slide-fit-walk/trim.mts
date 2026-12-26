// Temporary: what ends just above the footer, on paper: no letter and no picture may be hidden in a box, pressed flat, in the footer or off the paper.
//   trim.mts <browser> [theme ...]   Compares with BEFORE (1c5a449): the same sheets, the same widths. FIX=1 tries the rule on a runtime without it. SHOW=1 names every slide.
import { writeFileSync } from "node:fs";
import type { DeckData } from "../../packages/deck/src/index.ts";
import { before, build, check, done, launch, show, THEMES, type Engine } from "./lib.mts";
const [engine, ...named] = process.argv.slice(2), themes = named.length ? named : THEMES;
const values = Object.fromEntries([1, 2, 3, 4].map((i) => [`v${i}`, { key: `v${i}`, label: "x", value: i * 900, source: null, edited: null }]));
const data = { values, charts: { bar: { key: "bar", type: "bar", title: "Orders", categories: ["Q1", "Q2", "Q3", "Q4"], series: [{ name: "2026", valueKeys: ["v1", "v2", "v3", "v4"] }] } } } as unknown as DeckData;
const some = (n: number, f: (i: number) => string, by = "\n") => Array.from({ length: n }, (_, i) => f(i + 1)).join(by), fence = (n: number, pad = "") => `${pad}\`\`\`\n${some(n, (i) => `${pad}line ${i}`)}\n${pad}\`\`\``;
const PIC = "![](http://pic/900x360)", CHART = "{{chart:bar}}";
/** Each kind with `n` lines; what stands above it in the last ones takes about half of the slide. */
const KINDS: Record<string, (n: number) => string> = {
  code: (n) => fence(n),
  table: (n) => `| Model | Price |\n| --- | --- |\n${some(n, (i) => `| HX-${i} | US$${i} |`)}`,
  "table of plain HTML": (n) => `<table>${some(n, (i) => `<tr><td>HX-${i}</td><td>US$${i}</td></tr>`, "")}</table>`,
  quote: (n) => some(n, (i) => `> line ${i}`, "\n>\n"),
  list: (n) => some(n, (i) => `- point ${i}`),
  numbered: (n) => some(n, (i) => `${i}. point ${i}`),
  text: (n) => some(n, (i) => `Every order ${i} is inspected before it leaves the factory.`, " "),
  "code in a quote": (n) => `> Said\n>\n${fence(n, "> ")}`,
  "code in an item": (n) => `- Point\n\n${fence(n, "  ")}`,
  "list and code": (n) => `- one\n- two\n\n${fence(n)}`,
  "code and list": (n) => `${fence(n)}\n\n- one\n- two`,
  "code in a box": (n) => `<div style="background:#8884;padding:20px"><pre><code>${some(n, (i) => `line ${i}`)}</code></pre></div>`,
};
const LAYOUTS: Record<string, (md: string) => string> = {
  left: (md) => `<!-- .class: split -->\n\n## Terms\n\n### A\n\n${md}\n\n### B\n\n- one`, right: (md) => `<!-- .class: split -->\n\n## Terms\n\n### A\n\n- one\n\n### B\n\n${md}`,
  plain: (md) => `## Terms\n\n${md}`, center: (md) => `<!-- .class: center -->\n\n## Terms\n\n${md}`,
};
const S: { name: string; md: string }[] = [];
for (const [l, lay] of Object.entries(LAYOUTS)) for (const [k, kind] of Object.entries(KINDS)) {
  for (const n of [5, 7, 8, 9, 10, 11, 12, 13, 14, 16]) S.push({ name: `${l}, ${k}, ${n}`, md: lay(kind(n)) });
  for (const [m, media] of [["picture", PIC], ["chart", CHART]] as const) for (const n of m === "picture" ? [1, 3, 4, 5, 6, 7, 8, 9] : [2, 4]) S.push({ name: `${l}, ${m} above ${k}, ${n}`, md: lay(`${media}\n\n${kind(n)}`) });
}
for (const [l, lay] of Object.entries(LAYOUTS)) for (const [m, media] of [["picture", PIC], ["chart", CHART]] as const) for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) S.push({ name: `${l}, ${m} below a list, ${n}`, md: lay(`${KINDS.list(n)}\n\n${media}`) });
const PER = 160, browser = await launch(engine as Engine), jobs = themes.flatMap((t) => Array.from({ length: Math.ceil(S.length / PER) }, (_, i) => [t, i] as const));
type Seen = { wrong: string[]; sheets: number; widths: string; said: string | null };
const measure = () => {
  const said = new Map((window as any).webdeck.unfit().filter((u: any) => u.below).map((u: any) => [u.slide, `${u.below.what}: ${u.below.text}`]));
  dispatchEvent(new Event("beforeprint"));
  const out: Record<number, Seen> = {}, g = document.createRange();
  for (const s of document.querySelectorAll<HTMLElement>(".slide")) {
    if (!s.offsetHeight) continue;
    const S = s.getBoundingClientRect(), foot = S.top + 720 - (parseFloat(getComputedStyle(s).getPropertyValue("--wd-foot")) || 46), o = (out[+s.dataset.index!] ??= { wrong: [], sheets: 0, widths: "", said: (said.get(+s.dataset.index!) as string) ?? null }); o.sheets++;
    o.widths += [...s.querySelectorAll<HTMLElement>(":scope > .col, :scope > *, td, th")].map((c) => c.offsetWidth).join() + ";";
    const clips = [...s.querySelectorAll<HTMLElement>("*")].flatMap((e) => { if (e.closest("svg,.notes")) return []; const c = getComputedStyle(e), r = e.getBoundingClientRect(), cut = /inset\(([\d.]+)(?:px)?(?: ([\d.]+)(?:px)?)?(?: ([\d.]+)(?:px)?)?/.exec(c.clipPath); return [...(c.overflowY !== "visible" && c.display !== "inline" ? [{ e, by: c.overflowY, end: r.bottom - parseFloat(c.borderBottomWidth) }] : []), ...(cut ? [{ e, by: "clip-path", end: r.bottom - parseFloat(cut[3] ?? cut[1]) }] : [])]; });
    const says = (e: Element, what: string, r: DOMRect) => {
      if (r.bottom > foot + 1.5 && what[0] !== "<") o.wrong.push(`${what} ends ${Math.round(r.bottom - foot)} below the foot`);
      if (r.bottom > S.bottom + 1 || r.top < S.top - 1) o.wrong.push(`${what} is off the paper`);
      for (const c of clips) if (c.e.contains(e) && r.bottom > c.end + 2.5) o.wrong.push(`${what} is ${Math.round(r.bottom - c.end)} below the end of ${c.e.tagName}.${c.e.className} (${c.by})`);
    };
    const walk = document.createTreeWalker(s, 4);
    for (let t: any; (t = walk.nextNode()); ) { const e = t.parentElement; if (!t.data.trim() || e.closest("svg,.notes") || getComputedStyle(e).visibility === "hidden") continue; g.selectNodeContents(t); const r = [...g.getClientRects()].filter((r) => r.width > 1); if (r.length) says(e, `"${t.data.trim().split("\n").at(-1).slice(0, 14)}"`, r.reduce((a, b) => (b.bottom > a.bottom ? b : a))); }
    for (const e of s.querySelectorAll<HTMLElement>("img, .wd-chart, .wd-chart > svg, figure > svg")) { const r = e.getBoundingClientRect(); if (!r.width) continue; says(e, `<${e.tagName}>`, r); if (e.tagName === "IMG" && Math.abs(r.width / r.height - 2.5) > 0.03) o.wrong.push(`the picture is pressed to ${Math.round(r.width)}x${Math.round(r.height)}`); }
    for (const p of s.querySelectorAll<HTMLElement>("pre, li, blockquote, p, tr")) { const next = p.nextElementSibling, a = p.getBoundingClientRect(), b = next?.getBoundingClientRect(); if (b?.height && b.width && b.top < a.bottom - 1.5 && b.bottom > a.bottom && getComputedStyle(p).float === "none") o.wrong.push(`${p.tagName} reaches into ${next!.tagName}`); }
  }
  return out;
};
const all: Record<string, [Seen, Seen]> = {};
await Promise.all([0, 1].map(async () => { for (let job; (job = jobs.shift()); ) {
  const [theme, part] = job, mine = S.slice(part * PER, (part + 1) * PER), html = build(mine.map((s) => s.md).join("\n\n---\n\n"), theme, "en", data), got = [];
  for (const old of [true, false]) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
    await show(p, old ? before(html) : html); if (!old && process.env.FIX) await p.addStyleTag({ content: ".slide.wd-page > .col > * { flex-shrink: 0; }" });
    await p.emulateMedia({ media: "print" }); await p.waitForTimeout(100); got.push(await p.evaluate(measure));
    if (!old && process.env.OUT && theme === "vellum" && part === 0) for (const n of [1 + mine.findIndex((s) => s.name === "left, picture above code, 7")]) { let k = 0; for (const e of await p.$$(`.slide[data-index="${n}"]`)) if (await e.evaluate((x) => (x as HTMLElement).offsetHeight)) writeFileSync(`${process.env.OUT}/trim-${engine}-vellum-${++k}.png`, await e.screenshot()); }
    await p.close();
  }
  mine.forEach((s, i) => (all[`${theme} | ${s.name}`] = [got[0][i + 1], got[1][i + 1]]));
} }));
await browser.close();
const sum = (k: 0 | 1) => { const by: Record<string, number> = {}; for (const [n, x] of Object.entries(all)) if (x[k].wrong.length) { const [t, l] = n.split(/ \| |, \d+$/), key = `${t} | ${l}`; by[key] = (by[key] ?? 0) + 1; } return by; };
if (process.env.SHOW) for (const [n, x] of Object.entries(all)) for (const k of [0, 1] as const) if (x[k].wrong.length) console.log(["before", "now   "][k], n, "|", x[k].wrong.slice(0, 2).join("; "));
console.log("before:", JSON.stringify(sum(0), null, 1)); console.log("now:", JSON.stringify(sum(1), null, 1));
for (const t of themes) { const mine = Object.entries(all).filter(([n]) => n.startsWith(`${t} |`)), bad = mine.filter(([, x]) => x[1].wrong.length), other = mine.filter(([, x]) => (x[0].sheets !== x[1].sheets || x[0].widths !== x[1].widths) && !x[0].wrong.length);
  check(`${t}: nothing is hidden, in the footer or off the paper (${mine.length} slides)`, !bad.length, `${bad.length}, first: ${bad[0]?.[0]}: ${bad[0]?.[1][1].wrong[0]}`); check(`${t}: a slide that was right before has as many sheets and the same widths`, !other.length, `${other.length}, first: ${other[0]?.[0]}`); }
// what the studio says and what paper does: the only difference allowed is a picture made smaller, which needs no further sheet
for (const t of themes) { const odd = Object.entries(all).filter(([n, x]) => n.startsWith(`${t} |`) && (x[1].said !== null) !== (x[1].sheets > 1)), small = odd.filter(([, x]) => /^(picture|chart)/.test(x[1].said ?? "")), rest = odd.filter((o) => !small.includes(o));
  console.log(`${t}: said not to fit and one sheet, a picture made smaller: ${small.length}`); for (const [n, x] of rest.slice(0, process.env.SHOW ? 99 : 3)) console.log(`   ODD ${n}: ${x[1].said} | ${x[1].sheets} sheets`); check(`${t}: the notice and the sheets agree`, !rest.length, rest.length); }
for (const t of themes) { const m = Object.entries(all).filter(([n]) => n.startsWith(`${t} |`)); console.log(`${t}: wrong before ${m.filter(([, x]) => x[0].wrong.length).length} (${m.filter(([n, x]) => x[0].wrong.length && / center,/.test(n)).length} centred), now ${m.filter(([, x]) => x[1].wrong.length).length}`); }
console.log(`${engine}: ${S.length} slides in each theme, ${Object.values(all).reduce((a, x) => a + x[1].sheets, 0)} sheets`); done(themes.length * 3);
