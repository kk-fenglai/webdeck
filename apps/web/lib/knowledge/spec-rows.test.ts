import test from "node:test";
import assert from "node:assert/strict";
import { followSpecs, specFields, typeInSpec, type SpecRow } from "./spec-rows";

const read = (specs: Record<string, string>, rows: SpecRow[] = [], mine: Record<string, string> = {}) =>
  followSpecs(rows, Object.keys({ ...specs, ...mine }), (name) => mine[name] ?? specs[name] ?? "");
const texts = (rows: SpecRow[]) => rows.map((r) => `${r.name}=${r.value}`);
const keyOf = (rows: SpecRow[], name: string) => rows.find((r) => r.name === name)!.key;
const type = (rows: SpecRow[], name: string, value = "") => typeInSpec(rows, rows.at(-1)!.key, { name, value });

test("a saved new spec and the one being typed after it stay the same rows", () => {
  const typing = type(type(read({ 容量: "500" }), "重量", "300 g"), "尺");
  const after = read({ 重量: "300 g", 容量: "500" }, typing);
  assert.deepEqual(texts(after), ["容量=500", "重量=300 g", "尺=", "="]);
  assert.deepEqual(after.map((r) => r.key), typing.map((r) => r.key));
});

test("specs added and removed elsewhere come and go without touching the other rows or their order", () => {
  const typing = type(read({ a: "1", b: "2" }), "new");
  const after = read({ b: "2", c: "3" }, typing);
  assert.deepEqual(texts(after), ["b=2", "c=3", "new=", "="]);
  assert.equal(keyOf(after, "b"), keyOf(typing, "b"));
  assert.equal(keyOf(after, "new"), keyOf(typing, "new"));
  assert.equal(new Set(after.map((r) => r.key)).size, after.length);
});

test("an untouched row shows the news, a touched one what was typed", () => {
  const rows = read({ a: "1", b: "2" });
  const typing = typeInSpec(rows, keyOf(rows, "a"), { value: "9" });
  assert.deepEqual(texts(read({ a: "5", b: "6" }, typing, { a: "9" })), ["a=9", "b=6", "="]);
  assert.deepEqual(texts(read({ a: "5", b: "6" }, typing)), ["a=5", "b=6", "="], "after choosing the latest");
});

test("half a name that is a spec added elsewhere does not take that spec over", () => {
  const typing = type(read({ a: "1" }), "size");
  const after = read({ a: "1", size: "XL" }, typing);
  assert.deepEqual(texts(after), ["a=1", "size=XL", "size=", "="]);
  const on = typeInSpec(after, typing.at(-2)!.key, { name: "sizes" });
  assert.equal(specFields(after, on, ["a", "size"])["spec:size"], "XL");
});

test("emptying, renaming and adding say so in the form's fields", () => {
  const rows = read({ a: "1", b: "2" });
  const emptied = typeInSpec(rows, keyOf(rows, "a"), { value: "" });
  const renamed = typeInSpec(emptied, keyOf(emptied, "b"), { name: "c" });
  assert.deepEqual(specFields(emptied, renamed, ["a", "b"]), { "spec:a": "", "spec:b": "", "spec:c": "2" });
  assert.deepEqual(specFields(renamed, type(renamed, "d"), ["a", "b"]), { "spec:a": "", "spec:b": "", "spec:c": "2" });
  assert.deepEqual(texts(read({ c: "2" }, renamed)), ["a=", "c=2", "="]);
});
