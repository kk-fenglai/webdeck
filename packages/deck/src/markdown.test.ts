import test from "node:test";
import assert from "node:assert/strict";
import { buildDeck } from "./markdown";
import type { DeckChart, DeckData, DeckValue } from "./data";

function data(vals: Record<string, Partial<DeckValue>>, charts: Record<string, DeckChart> = {}): DeckData {
  const values: Record<string, DeckValue> = {};
  for (const [k, v] of Object.entries(vals)) values[k] = { key: k, label: k, value: 0, source: null, edited: null, ...v };
  return { values, charts };
}
const chart: DeckChart = {
  key: "c",
  type: "bar",
  title: "收入",
  categories: ["1月", "2月", "3月"],
  series: [
    { name: "A", valueKeys: ["a1", "a2", "a3"] },
    { name: "B", valueKeys: ["b1", "b2", "b3"] },
  ],
};
const chartData = () =>
  data({ a1: { value: 1 }, a2: { value: 2 }, a3: { value: 3 }, b1: { value: 4 }, b2: { value: 5 }, b3: { value: 6 } }, { c: chart });

test("value reference renders formatted value", () => {
  const { html } = buildDeck("# 增长 {{v:g}}", { data: data({ g: { value: 18, unit: "%" } }) });
  assert.match(html, /<span class="wd-v" data-key="g">18%<\/span>/);
});
test("unknown value key renders a todo chip, no braces left", () => {
  const { html } = buildDeck("# {{v:nope}}", { data: data({}) });
  assert.match(html, /class="wd-todo"[^>]*>缺少数据：nope/);
  assert.doesNotMatch(html, /\{\{v:/);
});
test("no data option leaves {{v:}} as todo too", () => {
  const { html } = buildDeck("# {{v:x}}\n\n{{chart:y}}");
  assert.match(html, /缺少数据：x/);
  assert.match(html, /缺少数据：y/);
  assert.doesNotMatch(html, /\{\{(v|chart):/);
});
test("chart line becomes a figure with one rect per bar", () => {
  const { html } = buildDeck("# t\n\n{{chart:c}}", { data: chartData() });
  assert.match(html, /<figure class="wd-chart"/);
  assert.equal((html.match(/<rect class="wd-bar"/g) ?? []).length, 6);
  assert.doesNotMatch(html, /<p>\s*<figure/);
});
test("unknown chart key renders a todo chip", () => {
  const { html } = buildDeck("# t\n\n{{chart:zzz}}", { data: chartData() });
  assert.match(html, /缺少数据：zzz/);
});
test("value inside inline code and code blocks is not replaced", () => {
  const { html } = buildDeck("# t\n\n`{{v:g}}` and {{v:g}}\n\n```\n{{v:g}}\n```", { data: data({ g: { value: 5 } }) });
  assert.match(html, /<code>\{\{v:g\}\}<\/code>/);
  assert.match(html, /<pre><code>\{\{v:g\}\}/);
  assert.equal((html.match(/class="wd-v"/g) ?? []).length, 1);
});
test("embedData is JSON-escaped into head", () => {
  const { html } = buildDeck("# x", { embedData: { title: "</script><b>" } });
  assert.match(html, /<script type="application\/json" id="webdeck-data">/);
  assert.doesNotMatch(html, /<\/script><b>/);
  assert.match(html, /\\u003c\/script>/);
});
test("refs in speaker notes are replaced", () => {
  const { html } = buildDeck("# t\n\n???\n数字 {{v:g}} 缺 {{v:nope}}", { data: data({ g: { value: 7 } }) });
  assert.match(html, /<aside class="notes">[\s\S]*class="wd-v" data-key="g">7</);
  assert.doesNotMatch(html, /\{\{v:/);
});
test("existing chart ref outside a lone paragraph still renders the chart", () => {
  const { html } = buildDeck("# t\n\n{{chart:c}}\n{{chart:c}}\n\n- {{chart:c}}", { data: chartData() });
  assert.equal((html.match(/<figure class="wd-chart"/g) ?? []).length, 3);
  assert.doesNotMatch(html, /缺少数据/);
});

test("fileNames option names chart sources instead of file ids", () => {
  const d = chartData();
  d.values.a1.source = { kind: "cell", fileId: "f-123", sheet: "S", cell: "B2" };
  const { html } = buildDeck("# t\n\n{{chart:c}}", { data: d, fileNames: { "f-123": "销售.xlsx" } });
  assert.match(html, /class="wd-src" title="销售\.xlsx"/);
  assert.doesNotMatch(html, /f-123/);
});

test("a value that could not be computed (value '') renders as missing, not an empty span", () => {
  const html = buildDeck("# 增长 {{v:g}}", { data: data({ g: { value: "", source: { kind: "derived", op: "pct_change", of: ["a", "b"] } } }) }).html;
  assert.match(html, /缺少数据：g/);
  assert.doesNotMatch(html, /class="wd-v" data-key="g"/);
});
