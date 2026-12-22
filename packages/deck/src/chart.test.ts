import test from "node:test";
import assert from "node:assert/strict";
import { renderChart } from "./chart";
import type { DeckChart, DeckValue } from "./data";

const v = (key: string, value: number | string, extra: Partial<DeckValue> = {}): DeckValue => ({ key, label: key, value, source: null, edited: null, ...extra });
const values = {
  a1: v("a1", 50, { source: { kind: "cell", fileId: "sales.xlsx", sheet: "S", cell: "A1" } }),
  a2: v("a2", 100, { source: { kind: "cell", fileId: "sales.xlsx", sheet: "S", cell: "A2" } }),
  b1: v("b1", 25, { unit: "%", source: { kind: "quote", fileId: "memo.pdf", page: 1, quote: "q" } }),
  b2: v("b2", 75, { source: { kind: "derived", op: "sum", of: ["a1", "b1"] } }),
};
const base: DeckChart = {
  key: "c",
  type: "bar",
  title: "T",
  categories: ["x", "y"],
  series: [
    { name: "A", valueKeys: ["a1", "a2"] },
    { name: "B", valueKeys: ["b1", "b2"] },
  ],
};

test("bar heights scale to the max value", () => {
  const html = renderChart(base, values);
  const h = [...html.matchAll(/<rect class="wd-bar"[^>]* height="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.equal(h.length, 4);
  assert.equal(h[1], Math.max(...h));
  assert.ok(Math.abs(h[0] - h[1] / 2) < 0.2);
});
test("line chart emits one <polyline> per series", () => {
  const html = renderChart({ ...base, type: "line" }, values);
  assert.equal((html.match(/<polyline/g) ?? []).length, 2);
});
test("table type renders <table> with formatted values", () => {
  const html = renderChart({ ...base, type: "table" }, values);
  assert.match(html, /<table/);
  assert.match(html, /<td>25%<\/td>/);
  assert.match(html, /<td>100<\/td>/);
  assert.doesNotMatch(html, /<svg/);
});
test("source caption lists distinct source files via .wd-src", () => {
  const html = renderChart(base, values);
  assert.equal((html.match(/class="wd-src"/g) ?? []).length, 2);
  assert.match(html, /title="sales\.xlsx"/);
  assert.match(html, /title="memo\.pdf"/);
});
test("svg uses var(--wd-chart-N) for series colours and has viewBox, no fixed width", () => {
  const html = renderChart(base, values);
  assert.match(html, /viewBox="0 0 640 300"/);
  assert.match(html, /width="100%"/);
  assert.match(html, /var\(--wd-chart-1\)/);
  assert.match(html, /var\(--wd-chart-2\)/);
  assert.doesNotMatch(html, /<svg[^>]* width="\d+"/);
});
test("missing valueKey is skipped and flagged in the caption", () => {
  const html = renderChart({ ...base, series: [{ name: "A", valueKeys: ["a1", "gone"] }] }, values);
  assert.equal((html.match(/<rect class="wd-bar"/g) ?? []).length, 1);
  assert.match(html, /<figcaption>[^]*class="wd-todo">缺少数据：gone</);
  const line = renderChart({ ...base, type: "line", series: [{ name: "A", valueKeys: ["a1", "gone"] }] }, values);
  assert.match(line, /points="[\d.]+,[\d.]+"/);
  assert.match(line, /缺少数据：gone/);
});

test("source caption shows file names from the map, 文件已删除 for unknown ids", () => {
  const html = renderChart(base, values, { "sales.xlsx-id": "x", "sales.xlsx": "销售数据.xlsx" });
  assert.match(html, /<span class="wd-src" title="销售数据\.xlsx">销售数据\.xlsx<\/span>/);
  assert.match(html, /<span class="wd-src" title="文件已删除">文件已删除<\/span>/);
  assert.doesNotMatch(html, /memo\.pdf/);
  const gone = renderChart(base, values, {});
  assert.equal((gone.match(/class="wd-src"/g) ?? []).length, 1, "two deleted files collapse into one caption");
});

test("source caption names the file a product card was read from, or the card when a person typed it", () => {
  const from = (extra: object) => ({ source: { kind: "card" as const, cardId: "secret-id", field: "moq", card: "K-200 封边机", ...extra } });
  const html = renderChart({ ...base, series: [{ name: "A", valueKeys: ["a1", "a2"] }] }, { a1: v("a1", 5, from({ file: "目录.pdf", page: 3 })), a2: v("a2", 6, from({})) }, {});
  assert.deepEqual([...html.matchAll(/class="wd-src" title="([^"]+)"/g)].map((m) => m[1]), ["目录.pdf", "K-200 封边机"]);
  assert.doesNotMatch(html, /secret-id/);
});

const rects = (html: string) => [...html.matchAll(/<rect class="wd-bar"[^>]* y="([\d.-]+)" width="[\d.]+" height="([\d.]+)"/g)].map((m) => ({ y: Number(m[1]), h: Number(m[2]) }));
const axisY = (html: string) => Number(html.match(/<line x1="[\d.]+" y1="([\d.]+)"/)![1]);

test("an uncomputable value (value '') draws no bar or point and is listed as missing", () => {
  const vals = { ...values, b1: v("b1", "", { source: { kind: "derived", op: "ratio", of: ["a1", "z"] } }) };
  const bar = renderChart(base, vals);
  assert.equal(rects(bar).length, 3);
  assert.match(bar, /缺少数据：b1/);
  const line = renderChart({ ...base, type: "line" }, vals);
  assert.equal([...line.matchAll(/<circle /g)].length, 3);
  assert.match(line, /缺少数据：b1/);
});

test("negative values are drawn below a zero baseline", () => {
  const vals = { p: v("p", 100), n: v("n", -50) };
  const chart: DeckChart = { key: "c", type: "bar", categories: ["x", "y"], series: [{ name: "A", valueKeys: ["p", "n"] }] };
  const bar = renderChart(chart, vals);
  const [pos, neg] = rects(bar);
  const zero = axisY(bar);
  assert.ok(Math.abs(pos.y + pos.h - zero) < 0.2, "positive bar ends at the baseline");
  assert.ok(Math.abs(neg.y - zero) < 0.2, "negative bar starts at the baseline");
  assert.ok(Math.abs(neg.h - pos.h / 2) < 0.2);
  assert.match(bar, />-50</);
  const line = renderChart({ ...chart, type: "line" }, vals);
  const cy = [...line.matchAll(/<circle cx="[\d.]+" cy="([\d.]+)"/g)].map((m) => Number(m[1]));
  const lineZero = axisY(line);
  assert.ok(cy[0] < lineZero && cy[1] > lineZero);
});

test("with no negative values the zero baseline stays at the bottom, even when all values are zero or missing", () => {
  const chart: DeckChart = { key: "c", type: "bar", categories: ["x", "y"], series: [{ name: "A", valueKeys: ["p", "q"] }] };
  const bottom = 300 - 40;
  for (const vals of [{ p: v("p", 0), q: v("q", 0) }, { p: v("p", ""), q: v("q", "") }]) {
    for (const type of ["bar", "line"] as const) {
      const html = renderChart({ ...chart, type }, vals);
      assert.ok(Math.abs(axisY(html) - bottom) < 0.2, `${type} baseline at plot bottom`);
    }
  }
});

test("the value label of a negative bar sits above the category labels", () => {
  const vals = { p: v("p", 100), n: v("n", -50) };
  const chart: DeckChart = { key: "c", type: "bar", categories: ["x", "y"], series: [{ name: "A", valueKeys: ["p", "n"] }] };
  const html = renderChart(chart, vals);
  const label = Number(html.match(/<text x="[\d.]+" y="([\d.]+)" font-size="11" text-anchor="middle"[^>]*>-50</)![1]);
  const cat = Number(html.match(/<text x="[\d.]+" y="([\d.]+)" font-size="12" text-anchor="middle"[^>]*>y</)![1]);
  const [, neg] = rects(html);
  assert.ok(label > neg.y + neg.h, "label is below the bar end");
  assert.ok(label + 4 < cat - 12 + 2 || label < cat - 12, `label ${label} clears category label ${cat}`);
});

test("the axis writes its end the way the value is written", () => {
  const top = (unit?: string) => renderChart({ ...base, categories: ["x"], series: [{ name: "A", valueKeys: ["a"] }] }, { a: { ...v("a", 2000), unit } }).match(/font-size="11" text-anchor="end"[^>]*>([^<]*)</)?.[1];
  assert.equal(top("pcs"), "2,000");
  assert.equal(top("年"), "2000");
});
