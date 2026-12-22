import test from "node:test";
import assert from "node:assert/strict";
import { reportEmbed, unlinkedAttachments } from "./content";
import type { DeckData, DeckValue } from "../../../../packages/deck/src/data";

const val = (key: string, value: number | string, extra: Partial<DeckValue> = {}): DeckValue => ({ key, label: key, value, source: null, edited: null, ...extra });
const data = (...vs: DeckValue[]): DeckData => ({ values: Object.fromEntries(vs.map((v) => [v.key, v])), charts: {} });

test("reportEmbed carries metadata, values and charts but not source quotes", () => {
  const d = data(
    val("rev", 10, { source: { kind: "quote", fileId: "f1", page: 2, quote: "secret original text" } }),
    val("cost", 4, { source: { kind: "cell", fileId: "f1", sheet: "S", cell: "B2" }, edited: { by: "u", at: "2026-01-01", original: 3 } }),
  );
  d.charts.c = { key: "c", type: "bar", categories: ["a"], series: [{ name: "s", valueKeys: ["rev"] }] };
  const out = reportEmbed({ title: "周报", period: "2026-W47" }, "销售部", "张三", 3, d, new Date("2026-11-20T00:00:00Z"), { files: { f1: "sales.xlsx" }, users: { u: "李四" } });
  assert.equal(out.title, "周报");
  assert.equal(out.department, "销售部");
  assert.equal(out.period, "2026-W47");
  assert.equal(out.author, "张三");
  assert.equal(out.version, 3);
  assert.equal(out.publishedAt, "2026-11-20T00:00:00.000Z");
  const json = JSON.stringify(out);
  assert.ok(!json.includes("secret original text"));
  const values = out.values as Record<string, DeckValue>;
  assert.deepEqual(values.cost.edited, { by: "李四", at: "2026-01-01", original: 3 });
  assert.deepEqual(values.cost.source, { kind: "cell", file: "sales.xlsx", sheet: "S", cell: "B2" });
  assert.deepEqual(values.rev.source, { kind: "quote", file: "sales.xlsx", page: 2 });
  assert.ok(!json.includes("f1") && !json.includes('"u"'));
  assert.ok((out.charts as Record<string, unknown>).c);
});

test("unknown editor is omitted and unknown file has no name", () => {
  const d = data(val("x", 1, { source: { kind: "cell", fileId: "gone", sheet: "S", cell: "A1" }, edited: { by: "ghost", at: "t", original: 0 } }));
  const out = reportEmbed({ title: "t", period: null }, null, null, 1, d);
  const x = (out.values as Record<string, { source: unknown; edited: unknown }>).x;
  assert.deepEqual(x.source, { kind: "cell", sheet: "S", cell: "A1" });
  assert.deepEqual(x.edited, { at: "t", original: 0 });
});

test("unlinkedAttachments lists ids not linked to the report", () => {
  assert.deepEqual(unlinkedAttachments(["a", "b", "c"], ["a", "c"]), ["b"]);
  assert.deepEqual(unlinkedAttachments([], ["a"]), []);
});

test("a value from a product card is embedded with the card's and file's names, without the card's id", () => {
  const d = data(
    val("moq", 5, { source: { kind: "card", cardId: "card-id-1", field: "moq", card: "K-200 封边机", file: "目录.xlsx", page: 3, sheet: "内部底价" } }),
    val("price", 1180, { source: { kind: "card", cardId: "card-id-2", field: "priceRange", card: "K-300 封边机" } }),
  );
  const out = reportEmbed({ title: "t", period: null }, null, null, 1, d);
  const values = out.values as Record<string, DeckValue>;
  assert.deepEqual(values.moq.source, { kind: "card", field: "moq", card: "K-200 封边机", file: "目录.xlsx", page: 3 });
  assert.deepEqual(values.price.source, { kind: "card", field: "priceRange", card: "K-300 封边机" });
  assert.ok(!JSON.stringify(out).includes("card-id"));
});
