import test from "node:test";
import assert from "node:assert/strict";
import { validateValues, type SourceFile } from "./sources";
import type { DeckValue } from "../../../../packages/deck/src/data";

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

test("derived and null sources pass through unchanged", () => {
  const vals = [mk({ key: "a", value: 5, source: { kind: "derived", op: "sum", of: ["x"] } }), mk({ key: "b", value: 3 })];
  const r = validateValues(vals, []);
  assert.deepEqual(r.values, vals);
  assert.equal(r.dropped.length + r.corrected.length, 0);
});
