// node --import tsx gen.mjs <dir>: every sample chart in every theme, on its own and beside text, as a published page with a translation.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildDeck, readerData, themeIndex } from "../../packages/deck/src/index.ts";
import { themeCss } from "../../packages/deck/src/theme-css.ts";
const dir = process.argv[2];
mkdirSync(dir, { recursive: true });
const { numbers, shapes } = JSON.parse(readFileSync(new URL("../../examples/fixtures/numbers/charts.json", import.meta.url), "utf8"));
const samples = [...numbers.map((n) => ({ ...n, categories: ["一月", "二月", "三月"], series: [{ name: "Sales", values: n.values }] })), ...shapes].flatMap((s) => ["bar", "line"].map((type) => ({ ...s, type, title: `${s.name}, ${type}` })));
const TEXT = { ar: "نص بجانب الرسم البياني يشرح الأرقام", en: "Text beside the chart that explains the numbers in it", "zh-CN": "图表旁边的说明文字，解释这些数字从哪里来，为什么变化" };
function page(theme, lang, list) {
  const values = {}, charts = {}, text = TEXT[lang];
  list.forEach((s, i) => {
    const series = s.series.map((x, k) => ({ name: x.name, valueKeys: x.values.map((value, j) => { const key = `c${i}_${k}_${j}`; values[key] = { key, label: key, value, unit: s.unit, source: null, edited: null }; return key; }) }));
    charts[`c${i}`] = { key: `c${i}`, type: s.type, title: s.title, categories: s.categories, series };
  });
  const md = list.flatMap((s, i) => [`## ${s.title}\n\n${text}\n\n{{chart:c${i}}}\n\n${text}`, `<!-- .class: split -->\n## ${s.title}\n\n### A\n\n${text} ${text}\n\n### B\n\n{{chart:c${i}}}`]).join("\n\n---\n\n");
  return buildDeck(md, { meta: { title: "a </head> b", lang, theme }, for: "readers", publishedAt: new Date(), data: readerData({ values, charts }), themeCss }).html;
}
const zh = samples.filter((s) => !s.lang), ar = samples.filter((s) => s.lang === "ar");
for (const { slug } of themeIndex) for (const [name, lang, list] of [["zh", "zh-CN", zh], ["en", "en", zh], ["ar", "ar", ar]]) writeFileSync(join(dir, `${slug}.${name}.html`), page(slug, lang, list));
writeFileSync(join(dir, "titles.json"), JSON.stringify({ zh: zh.map((s) => s.title), en: zh.map((s) => s.title), ar: ar.map((s) => s.title) }));
