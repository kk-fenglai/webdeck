// Temporary: pictures and charts beside a long line of code in one column, and pictures and charts presented on a phone.
import { build, launch, show, THEMES } from "./lib.mts";
const values = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`v${i}`, { key: `v${i}`, label: "x", value: 1200 + i * 900, source: null, edited: null }]));
const data: any = { values, charts: { bar: { key: "bar", type: "bar", title: "各季度出货量", categories: ["一", "二", "三", "四"], series: [{ name: "甲", valueKeys: ["v1", "v3", "v5", "v7"] }] } } };
const CODE = "```\n" + "const quote = await fetch('https://api.example.com/v2/quotes?series=HX-200&currency=USD&incoterm=FOB&port=Ningbo&quantity=5000&finish=anodised');\n```";
const pic = "![图](http://pic/2400x400)", chart = "{{chart:bar}}", split = (a: string, b = "- 一\n- 二") => `<!-- .class: split -->\n\n## 标题\n\n### 左\n\n${a}\n\n### 右\n\n${b}`;
const browser = await launch();
const run = async (theme: string, viewport: { width: number; height: number }, query: string, cases: [string, string][]) => {
  const page = await browser.newPage({ viewport });
  await show(page, build(cases.map((c) => c[1]).join("\n\n---\n\n"), theme, "zh-CN", data), query);
  const got = await page.evaluate(() => { const u = window.webdeck.unfit(); return [...document.querySelectorAll(".slide")].map((s, i) => {
    const b = s.getBoundingClientRect(), k = b.width / (s as HTMLElement).offsetWidth, m = [...s.querySelectorAll("img,svg")].map((e) => e.getBoundingClientRect()).find((r) => r.width)!, pre = s.querySelector("pre")?.getBoundingClientRect();
    return { l: Math.round((m.left - b.left) / k), r: Math.round((m.right - b.left) / k), code: pre && Math.round((pre.right - b.left) / k), unfit: u.find((x: any) => x.slide === i + 1) }; }); });
  cases.forEach(([n], i) => console.log(theme, viewport.width, n, got[i].l < 0 || got[i].r > 1280 ? "PAST THE SIDE" : "inside", JSON.stringify(got[i])));
  await page.close();
};
for (const theme of THEMES) await run(theme, { width: 1280, height: 720 }, "?mode=read", [["picture+code", split(`${pic}\n\n${CODE}`)], ["chart+code", split(`${chart}\n\n${CODE}`)], ["picture, code right", split(pic, CODE)]]);
for (const theme of ["light", "vellum", "emerald-editorial", "cobalt-grid"]) for (const v of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) await run(theme, v, "?mode=present", [["picture", `## 标题\n\n${pic}`], ["chart", `## 标题\n\n${chart}`], ["picture center", `<!-- .class: center -->\n\n${pic}`], ["chart center", `<!-- .class: center -->\n\n${chart}`], ["split", split(pic, chart)]]);
await browser.close();
// the old problem of a chart on a centred slide, for the report
if (process.env.OUT) {
  const b = await launch(), md = [`## 标题\n\n${chart}`, `<!-- .class: center -->\n\n## 标题\n\n${chart}`].join("\n\n---\n\n");
  for (const theme of THEMES) {
    const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
    await show(page, build(md, theme, "zh-CN", data), "?mode=present#/2");
    console.log(theme, await page.evaluate(() => [...document.querySelectorAll(".slide")].map((s) => { const g = s.querySelector("svg")!, w = g.getBoundingClientRect().width; return `${Math.round(w)} wide, letters ${(parseFloat(getComputedStyle(g.querySelector("text")!).fontSize) * w / g.viewBox.baseVal.width).toFixed(1)}`; }).join(" | centred: ")));
    if (theme === "light") await page.screenshot({ path: `${process.env.OUT}/old-problem-centred-chart-light.png` });
    await page.close();
  }
  await b.close();
}
