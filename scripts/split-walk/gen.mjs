// node --import tsx gen.mjs <tree> <out>: the sample slides in every theme of that tree, built by its own code as a published page.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const [tree, out] = process.argv.slice(2).map((p) => resolve(p));
const load = (p) => import(pathToFileURL(join(tree, "packages/deck/src", p)).href);
const deck = await load("index.ts");
const themeCss = existsSync(join(tree, "packages/deck/src/theme-css.ts")) ? (await load("theme-css.ts")).themeCss : undefined;

const values = {}, charts = {};
const chart = (key, type, categories, series) => {
  charts[key] = { key, type, title: "Pieces shipped", categories, series: series.map(([name, nums], s) => ({ name, valueKeys: nums.map((value, i) => { const k = `${key}_${s}_${i}`; values[k] = { key: k, label: k, value, unit: "pcs", source: null, edited: null }; return k; }) })) };
};
chart("year", "bar", ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], [["Trail500", [21000, 34000, 42000, 61000, 80000, 72000, 64000, 58000, 49000, 53000, 67000, 91000]], ["Office350", [12000, 15000, 24000, 30000, 41000, 38000, 36000, 31000, 27000, 29000, 35000, 44000]]]);
chart("few", "bar", ["Germany", "France", "Netherlands", "Other"], [["Share", [40, 25, 20, 15]]]);
const row = (cells) => `| ${cells.join(" | ")} |`;
const HEAD = ["Model", "Carton size", "Pieces per carton", "Gross weight", "Net weight", "20GP load", "40HQ load"];
const X = {
  chart: "{{chart:year}}",
  "small chart": "{{chart:few}}",
  table: [HEAD, HEAD.map(() => "---"), ["WT-500-B", "52 × 36 × 28 cm", "24 pcs", "12.5 kg", "11.0 kg", "12,960 pcs", "31,200 pcs"], ["WT-350-C", "46 × 32 × 24 cm", "24 pcs", "9.8 kg", "8.6 kg", "18,240 pcs", "43,900 pcs"]].map(row).join("\n"),
  url: `https://www.example.com/reports/2026/${"europe-north-shipping-".repeat(4)}final.html?lang=en`,
  word: "The Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft ordered twice.",
  code: "```\ncurl --request POST https://api.example.com/v1/orders --header 'Content-Type: application/json' --data @order.json\n```",
  "inline code": "Run `@example/orders-export-for-the-northern-warehouses-2026.12.23-final` once.",
  picture: `![A picture](data:image/jpeg;base64,${readFileSync(new URL("../../apps/web/public/themes/signal.jpg", import.meta.url)).toString("base64")})`,
};
const T = "Text beside it that says what the numbers mean for the next order.", LIST = "- Ready in 30 days\n- Samples in 7 days";
const split = (h2, ...cols) => `<!-- .class: split -->\n## ${h2}\n\n${cols.map(([h3, x]) => `### ${h3}\n\n${x}`).join("\n\n")}`;
const cases = [
  ...Object.entries(X).map(([name, x]) => [`split: ${name}`, split("What we ship", ["Why", T], ["Detail", x])]),
  ["split: table and chart", split("What we ship", ["Boxes", X.table], ["Months", X.chart])],
  ["split: chart first", split("What we ship", ["Months", X.chart], ["Why", T])],
  ["split: three columns", split("What we ship", ["Why", T], ["Boxes", X.table], ["Months", X.chart])],
  ["split: url in a list", split("What we ship", ["Why", T], ["Links", `- ${X.url}\n- Second`])],
  ["split: long word in the title", split("Donaudampfschifffahrtselektrizitätenhauptbetriebswerk", ["Why", T], ["Detail", LIST])],
  ["split: long word over a column", split("What we ship", ["Donaudampfschifffahrtselektrizitätenhauptbetriebswerk", T], ["Detail", LIST])],
  ["split: text only", split("What we ship", ["Why", T], ["Detail", LIST])],
  ...Object.entries(X).map(([name, x]) => [`one column: ${name}`, `## What we ship\n\n${T}\n\n${x}`]),
  ["one column: long word in the title", `## Donaudampfschifffahrtselektrizitätenhauptbetriebswerk\n\n${T}`],
  ["one column: text only", `## What we ship\n\n${T}\n\n${LIST}`],
  ...Object.entries(X).map(([name, x]) => [`centred: ${name}`, `<!-- .class: center -->\n## What we ship\n\n${x}`]),
  ["quote: url", `> ${X.url}`],
  ["cover: long word", `<!-- .class: cover -->\n# Donaudampfschifffahrtselektrizitätenhauptbetriebswerk\n\n${T}`],
];

mkdirSync(out, { recursive: true });
const data = deck.readerData ? deck.readerData({ values, charts }) : { values, charts };
const { themes } = JSON.parse(readFileSync(join(tree, "themes/index.json"), "utf8"));
for (const { slug } of themes) for (const lang of ["en", "ar"]) {
  const { html, slides } = deck.buildDeck(cases.map(([, md]) => md).join("\n\n---\n\n"), { meta: { title: "Walk", lang, theme: slug }, for: "readers", publishedAt: new Date(0), data, themeCss });
  if (slides !== cases.length) throw new Error(`${slides} slides of ${cases.length}`);
  writeFileSync(join(out, `${slug}.${lang}.html`), html);
}
writeFileSync(join(out, "cases.json"), JSON.stringify(cases.map(([name]) => name)));
console.log(`${out}: ${themes.length} themes, ${cases.length} slides`);
