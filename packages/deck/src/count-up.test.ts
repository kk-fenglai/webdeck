import test from "node:test";
import assert from "node:assert/strict";
import { buildDeck } from "./markdown";
import type { DeckValue } from "./data";

type Case = Partial<DeckValue> & Pick<DeckValue, "label" | "value">;

/** Whether the built page lets this number count up: the mark the runtime reads. */
function moves(c: Case, md = "- {{v:n}}", lang = "en"): boolean {
  const v: DeckValue = { key: "n", source: null, edited: null, ...c };
  const { html } = buildDeck(md.replaceAll("v:n", `v:${v.key}`), { meta: { lang }, data: { values: { [v.key]: v }, charts: {} }, themeCss: () => "" });
  const span = html.match(/<span class="wd-v"[^>]*>/)?.[0];
  assert.ok(span, `${c.label} is on the page`);
  return / data-count[ >]/.test(span);
}
const card = (field: string) => ({ kind: "card" as const, cardId: "c", field });

const STILL: Record<string, Case> = {
  "a price in USD": { label: "Unit price", value: 4.2, unit: "USD" },
  "a price in USD under a model's name": { label: "Alpine 500", value: 4.2, unit: "USD" },
  "a price with a euro sign": { label: "Alpine 500", value: 4.2, unit: "€" },
  "a price in yuan": { label: "保温杯", value: 32, unit: "元/只" },
  "a price with a written display": { label: "Alpine 500", value: 4.2, display: "$4.20 / pc" },
  "a price whose display has no currency": { label: "Alpine 500", value: 4.2, unit: "USD", display: "4.20" },
  "a price stored as text": { label: "Alpine 500", value: "USD 1,180-1,300 FOB Ningbo" },
  "a price in an unlisted currency": { label: "Alpine 500", value: 17, unit: "zł" },
  "a price with no unit": { label: "单价", value: 32 },
  "a price known only by its key": { label: "Alpine 500", key: "unit_price", value: 32 },
  "a price per person": { label: "Training per head, staff", value: 50, unit: "USD" },
  "an order total": { label: "合计", value: 32000, unit: "元" },
  "a discount": { label: "Discount above 5,000 pcs", value: 5, unit: "%" },
  "a price rise": { label: "价格涨幅", value: 5, unit: "%" },
  "a card's price": { label: "Alpine 500 staff edition", value: 32, source: card("priceRange") },
  "a card's MOQ": { label: "团购人数", value: 30, unit: "人", source: card("moq") },
  "a card's price kept as a spec": { label: "Growth kit", value: 32, source: card("spec:单价") },
  "起订量": { label: "起订量", value: 1000, unit: "只" },
  "最小订购量": { label: "最小订购量", value: 30, unit: "家" },
  "MOQ": { label: "MOQ", value: 1000, unit: "pcs" },
  "Minimum order": { label: "Minimum order", value: 1000 },
  "a German MOQ": { label: "Mindestbestellmenge", value: 500, unit: "Stück" },
  "pcs with no explanation": { label: "Quantity", value: 1000, unit: "pcs" },
  "a number with no explanation": { label: "n", value: 1000 },
  "a founding year": { label: "Founded", value: 2018 },
  "a year with 年": { label: "成立年份", value: 2018, unit: "年" },
  "a year with a written display": { label: "Growth since", value: 2018, display: "2018年" },
  "a year stored as text": { label: "成立", value: "2018" },
  "a range of years": { label: "Growth", value: "2019-2024" },
};
const MOVES: Record<string, Case> = {
  "a percentage": { label: "准时交付率", value: 98, unit: "%" },
  "a fraction shown as a percentage": { label: "客户流失率", value: 0.04, display: "4%" },
  "growth": { label: "YoY growth", value: 18, display: "+18%" },
  "headcount in Chinese": { label: "员工", value: 260, unit: "人" },
  "headcount in English": { label: "Team", value: 1950, unit: "employees" },
  "headcount with no unit": { label: "员工人数", value: 260 },
  "revenue": { label: "7月收入", value: 420, unit: "万元" },
  "annual sales, by key": { label: "Export", key: "annual_sales", value: 12, unit: "M USD" },
  "customers": { label: "季末客户数", value: 86, unit: "家" },
  "lead time": { label: "Lead time", value: 45, unit: "days" },
  "years in business": { label: "Experience", value: 20, unit: "年" },
  "factory area": { label: "Floor area", value: 12000, unit: "m2" },
};

test("prices, order quantities, years and anything unclear stay still", () => {
  for (const [name, c] of Object.entries(STILL)) assert.equal(moves(c), false, name);
});

test("numbers that are clearly something else still count up", () => {
  for (const [name, c] of Object.entries(MOVES)) assert.equal(moves(c), true, name);
});

test("the same holds in a table, a heading, a translation and the editable preview", () => {
  for (const md of ["| A | B |\n| --- | --- |\n| x | {{v:n}} |", "## {{v:n}}\n\ntext", "**{{v:n}}** pro Stück"]) {
    for (const lang of ["zh-CN", "de"]) {
      assert.equal(moves(STILL["a price in USD"], md, lang), false, md);
      assert.equal(moves(MOVES["a percentage"], md, lang), true, md);
    }
  }
  const values = { p: { key: "p", source: null, edited: null, ...STILL["MOQ"] }, g: { key: "g", source: null, edited: null, ...MOVES["growth"] } };
  const { html } = buildDeck("{{v:p}} {{v:g}}", { editable: true, data: { values, charts: {} }, themeCss: () => "" });
  assert.deepEqual([...html.matchAll(/<span class="wd-v" data-key="(\w)"( data-count)?/g)].map((m) => [m[1], !!m[2]]), [["p", false], ["g", true]]);
});
