// Temporary: can a picture or a chart pass the sides of a slide? Every theme, every layout.
import { build, launch, show, THEMES } from "./lib.mts";
const series = (n: number, k: number) => Array.from({ length: k }, (_, s) => ({ name: `系列${s + 1}`, valueKeys: Array.from({ length: n }, (_, i) => `v${(i * 7 + s * 3) % 9}`) }));
const values = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`v${i}`, { key: `v${i}`, value: 1200 + i * 900, format: "number", label: "x" }]));
const chart = (key: string, type: string, n: number, k: number) => [key, { key, type, title: "各季度出货量", categories: Array.from({ length: n }, (_, i) => `第${i + 1}季度`), series: series(n, k) }];
const data: any = { values, charts: Object.fromEntries([chart("bar", "bar", 4, 2), chart("line", "line", 12, 2), chart("many", "bar", 14, 3)]) };
const things: [string, string][] = [["2400x400", "![宽图](http://pic/2400x400)"], ["3000x3000", "![大图](http://pic/3000x3000)"], ["400x2400", "![高图](http://pic/400x2400)"], ["bar", "{{chart:bar}}"], ["line", "{{chart:line}}"], ["many", "{{chart:many}}"]];
const layouts: [string, (x: string) => string][] = [
  ["plain", (x) => `## 标题\n\n${x}`], ["center", (x) => `<!-- .class: center -->\n\n## 标题\n\n${x}`], ["cover", (x) => `<!-- .class: cover -->\n\n# 标题\n\n${x}`],
  ["split", (x) => `<!-- .class: split -->\n\n## 标题\n\n### 左\n\n${x}\n\n### 右\n\n- 一\n- 二`], ["list", (x) => `## 标题\n\n- 一 ${x}`], ["quote", (x) => `## 标题\n\n> ${x}`], ["cell", (x) => `## 标题\n\n| 图 | 说明 |\n| --- | --- |\n| ${x} | 文字 |`],
];
const cases = things.flatMap(([t, x]) => layouts.map(([l, f]) => ({ name: `${t} ${l}`, md: f(x) })));
const browser = await launch();
for (const theme of process.argv.length > 2 ? process.argv.slice(2) : THEMES) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await show(page, build(cases.map((c) => c.md).join("\n\n---\n\n"), theme, "zh-CN", data), "?mode=read");
  const got: any[] = await page.evaluate(() => [...document.querySelectorAll(".slide")].map((s) => {
    const b = s.getBoundingClientRect(), k = b.width / (s as HTMLElement).offsetWidth, m = [...s.querySelectorAll("img,svg")].map((e) => e.getBoundingClientRect()).find((r) => r.width);
    const label = s.querySelector("svg text"), size = label && +(parseFloat(getComputedStyle(label).fontSize) * m!.width / k / (s.querySelector("svg") as SVGSVGElement).viewBox.baseVal.width).toFixed(1);
    return m && { l: Math.round((m.left - b.left) / k), r: Math.round((m.right - b.left) / k), w: Math.round(m.width / k), h: Math.round(m.height / k), size };
  }));
  const out = cases.map((c, i) => ({ name: c.name, ...got[i] }));
  console.log(theme, "slides", got.length, "of", cases.length, "none drawn:", out.filter((o) => !o.w).map((o) => o.name).join(", ") || "-");
  for (const o of out) if (o.w && (o.l < 0 || o.r > 1280)) console.log("   PAST THE SIDE", JSON.stringify(o));
  if (theme === "light") for (const o of out) console.log("   ", JSON.stringify(o));
  await page.close();
}
await browser.close();
