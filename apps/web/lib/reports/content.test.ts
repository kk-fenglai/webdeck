import test from "node:test";
import assert from "node:assert/strict";
import { reportEmbed, sameContent } from "./content";
import type { DeckData, DeckValue } from "../../../../packages/deck/src/data";

const val = (key: string, value: number | string, extra: Partial<DeckValue> = {}): DeckValue => ({ key, label: key, value, source: null, edited: null, ...extra });
const data = (...vs: DeckValue[]): DeckData => ({ values: Object.fromEntries(vs.map((v) => [v.key, v])), charts: {} });

test("same markdown, different value → not same", () => {
  assert.equal(sameContent({ markdown: "# a", data: data(val("x", 1)) }, { markdown: "# a" }, data(val("x", 2))), false);
});

test("same markdown and equal data regardless of key order → same", () => {
  const a = { values: { x: val("x", 1), y: val("y", 2) }, charts: {} };
  const b = { charts: {}, values: { y: { edited: null, source: null, value: 2, label: "y", key: "y" }, x: val("x", 1) } };
  assert.equal(sameContent({ markdown: "# a", data: a }, { markdown: "# a" }, b), true);
});

test("proposal (data null on both) compares markdown only", () => {
  assert.equal(sameContent({ markdown: "# a", data: null }, { markdown: "# a" }, null), true);
  assert.equal(sameContent({ markdown: "# a", data: null }, { markdown: "# b" }, null), false);
});

test("report with a stored version that has no data is not same", () => {
  assert.equal(sameContent({ markdown: "# a", data: null }, { markdown: "# a" }, data(val("x", 1))), false);
});

test("reportEmbed carries metadata, values and charts but not source quotes", () => {
  const d = data(
    val("rev", 10, { source: { kind: "quote", fileId: "f1", page: 2, quote: "secret original text" } }),
    val("cost", 4, { source: { kind: "cell", fileId: "f1", sheet: "S", cell: "B2" }, edited: { by: "u", at: "2026-01-01", original: 3 } }),
  );
  d.charts.c = { key: "c", type: "bar", categories: ["a"], series: [{ name: "s", valueKeys: ["rev"] }] };
  const out = reportEmbed({ title: "周报", period: "2026-W47" }, "销售部", "张三", 3, d, new Date("2026-11-20T00:00:00Z"));
  assert.equal(out.title, "周报");
  assert.equal(out.department, "销售部");
  assert.equal(out.period, "2026-W47");
  assert.equal(out.author, "张三");
  assert.equal(out.version, 3);
  assert.equal(out.publishedAt, "2026-11-20T00:00:00.000Z");
  const json = JSON.stringify(out);
  assert.ok(!json.includes("secret original text"));
  const values = out.values as Record<string, DeckValue>;
  assert.deepEqual(values.cost.edited, { by: "u", at: "2026-01-01", original: 3 });
  assert.deepEqual(values.cost.source, { kind: "cell", fileId: "f1", sheet: "S", cell: "B2" });
  assert.equal((values.rev.source as { page: number }).page, 2);
  assert.ok((out.charts as Record<string, unknown>).c);
});
