import test from "node:test";
import assert from "node:assert/strict";
import { validateValues, type SourceFile } from "./sources";
import { formatValue, type DeckValue } from "../../../../packages/deck/src/data";
import { buildDeck } from "../../../../packages/deck/src/markdown";

const files: SourceFile[] = [
  {
    id: "f1",
    pages: [{ page: 2, text: "本月营收 1,234.5 万元，\n同比增长 18%。" }],
    sheets: [{ name: "月报", range: "A1:B2", truncated: false, cells: {
      B2: { v: 1234.5, t: "n" }, B3: { v: 0.18, w: "18%", t: "n" }, A2: { v: "9月", t: "s" },
    } }],
  },
];
const mk = (over: Partial<DeckValue>): DeckValue => ({ key: "k", label: "L", value: 0, source: null, edited: null, ...over });
const cell = (c: string, sheet = "月报") => ({ kind: "cell" as const, fileId: "f1", sheet, cell: c });
const quote = (q: string, page = 2) => ({ kind: "quote" as const, fileId: "f1", page, quote: q });

test("cell source: wrong value is corrected to the cell's v", () => {
  const r = validateValues([mk({ value: 999, source: cell("B2") })], files);
  assert.equal(r.values[0].value, 1234.5);
  assert.deepEqual(r.corrected, [{ key: "k", from: 999, to: 1234.5 }]);
  assert.equal(r.dropped.length, 0);
});

test("cell source: missing sheet or cell drops the value", () => {
  const r = validateValues([mk({ key: "a", source: cell("B2", "无") }), mk({ key: "b", source: cell("Z9") })], files);
  assert.equal(r.values.length, 0);
  assert.deepEqual(r.dropped.map((d) => d.key), ["a", "b"]);
});

test("percent cell: model value 18 with unit % matches v 0.18", () => {
  const r = validateValues([mk({ value: 18, unit: "%", source: cell("B3") })], files);
  assert.equal(r.values[0].value, 18);
  assert.equal(r.corrected.length, 0);
  assert.equal(validateValues([mk({ value: 0.18, source: cell("B3") })], files).corrected.length, 0);
  assert.equal(validateValues([mk({ value: 18, source: cell("B2") })], files).corrected.length, 1);
});

test("quote source: quote must be in page text ignoring whitespace, value must be in quote", () => {
  const ok = validateValues([mk({ value: 1234.5, source: quote("营收1,234.5万元， 同比") })], files);
  assert.equal(ok.values.length, 1);
  const bad = validateValues([mk({ value: 77, source: quote("本月营收 1,234.5 万元") })], files);
  assert.equal(bad.values.length, 0);
  assert.match(bad.dropped[0].reason, /数值/);
});

test("quote not found drops the value with a reason", () => {
  const r = validateValues([mk({ key: "a", source: quote("没有这句话") }), mk({ key: "b", source: quote("本月营收", 9) })], files);
  assert.equal(r.values.length, 0);
  assert.equal(r.dropped.length, 2);
  assert.ok(r.dropped.every((d) => d.reason.length > 0));
});

test("derived values pass through, display dropped", () => {
  const vals = [mk({ key: "a", value: 5, display: "99", source: { kind: "derived", op: "sum", of: ["x"] } })];
  const r = validateValues(vals, []);
  assert.deepEqual(r.values, [mk({ key: "a", value: 5, source: { kind: "derived", op: "sum", of: ["x"] } })]);
  assert.equal(r.dropped.length + r.corrected.length, 0);
});

test("critical: a model display never reaches the slide; the cell value does", () => {
  const f: SourceFile[] = [{ id: "f1", pages: [], sheets: [{ name: "月报", range: "A1:B2", truncated: false, cells: { B2: { v: 515, t: "n" } } }] }];
  const r = validateValues([mk({ key: "rev", value: 600, unit: "万元", display: "600万元", source: cell("B2") })], f);
  assert.equal(r.values[0].value, 515);
  assert.equal(r.values[0].display, undefined);
  assert.equal(formatValue(r.values[0]), "515万元");
  const html = buildDeck("# 收入 {{v:rev}}", { data: { values: { rev: r.values[0] }, charts: {} }, themeCss: () => "" }).html;
  assert.match(html, /515万元/);
  assert.doesNotMatch(html.slice(html.indexOf("<main"), html.indexOf("</main>")), /600/);
  // matching value, lying display
  const same = validateValues([mk({ value: 515, unit: "万元", display: "600万元", source: cell("B2") })], f);
  assert.equal(formatValue(same.values[0]), "515万元");
});

test("percent cell: a fraction value shows the cell's own text, a points value shows value + %", () => {
  const frac = validateValues([mk({ value: 0.18, display: "25%", source: cell("B3") })], files);
  assert.equal(formatValue(frac.values[0]), "18%");
  const points = validateValues([mk({ value: 18, unit: "%", display: "25%", source: cell("B3") })], files);
  assert.equal(formatValue(points.values[0]), "18%");
  const fixed = validateValues([mk({ value: 0.25, source: cell("B3") })], files);
  assert.equal(fixed.values[0].value, 0.18);
  assert.equal(formatValue(fixed.values[0]), "18%");
});

test("quote values drop the model display", () => {
  const r = validateValues([mk({ value: 1234.5, unit: "万元", display: "9999万元", source: quote("营收 1,234.5 万元") })], files);
  assert.equal(r.values.length, 1);
  assert.equal(formatValue(r.values[0]), "1,234.5万元");
});

test("null source: kept only when the number is in what the user wrote", () => {
  const user = "这个月新签了 12 家客户，团队是华东区";
  const r = validateValues([
    mk({ key: "a", value: 12 }),
    mk({ key: "b", value: 13 }),
    mk({ key: "c", value: "12" }),
    mk({ key: "d", value: "华东区" }),
    mk({ key: "e", value: 1 }),
  ], [], user);
  assert.deepEqual(r.values.map((v) => v.key), ["a", "c", "d"]);
  assert.deepEqual(r.dropped.map((d) => d.key), ["b", "e"]);
  assert.match(r.dropped[0].reason, /没有来源/);
  assert.deepEqual(validateValues([mk({ key: "a", value: 12 })], []).values, []);
  assert.equal(validateValues([mk({ value: 12 })], [], "2026 12 月").values.length, 1, "numbers separated by a space stay separate");
});

test("quote: a number inside a longer number does not match", () => {
  const f = (text: string): SourceFile[] => [{ id: "f1", pages: [{ page: 1, text }], sheets: null }];
  const keeps = (value: number | string, text: string, q = text) =>
    validateValues([mk({ value, source: quote(q, 1) })], f(text)).values.length === 1;
  for (const text of ["营收 118 万", "营收 180 万", "营收 2018 年", "营收 18.5 万", "营收 1.8 万"]) assert.equal(keeps(18, text), false, text);
  assert.equal(keeps(5, "共 1,234.5 万"), false);
  assert.equal(keeps(234.5, "共 1,234.5 万"), false);
  assert.equal(keeps(1234.5, "共 11234.5 万"), false);
  assert.equal(keeps("18", "营收 118 万"), false);
  assert.equal(keeps(18, "同比增长 18%"), true);
  assert.equal(keeps(18, "增长 18，其中"), true);
  assert.equal(keeps(1234.5, "共 1,234.5 万"), true);
  assert.equal(keeps("18", "同比增长 18%"), true);
  assert.equal(keeps("华东区", "负责华东区销售"), true);
});

test("cell source: string value \"18\" against numeric cell 0.18 is corrected to v", () => {
  const r = validateValues([mk({ value: "18", source: cell("B3") })], files);
  assert.equal(r.values[0].value, 0.18);
  assert.deepEqual(r.corrected, [{ key: "k", from: "18", to: 0.18 }]);
});
