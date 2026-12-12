import test from "node:test";
import assert from "node:assert/strict";
import { mergeValues } from "./merge";
import type { DeckValue } from "../../../../packages/deck/src/data";

const val = (key: string, value: number | string, extra: Partial<DeckValue> = {}): DeckValue => ({
  key,
  label: key,
  value,
  source: null,
  edited: null,
  ...extra,
});
const edit = (key: string, value: number, original: number): DeckValue =>
  val(key, value, { edited: { by: "u1", at: "2026-11-20T00:00:00Z", original } });

test("new keys are added, unedited keys are replaced", () => {
  const r = mergeValues({ a: val("a", 1) }, [val("a", 2), val("b", 3)], { scope: "deck" });
  assert.equal(r.values.a.value, 2);
  assert.equal(r.values.b.value, 3);
  assert.deepEqual(r.sourceChanged, []);
});

test("edited value survives an incoming value for the same key", () => {
  const cur = { k: edit("k", 17.6, 18) };
  const r = mergeValues(cur, [val("k", 18, { label: "new", unit: "%" })], { scope: "slide" });
  assert.deepEqual(r.values.k, cur.k);
  assert.deepEqual(r.kept, ["k"]);
  assert.deepEqual(r.sourceChanged, []);
});

test("edited value survives when incoming omits the key, even in deck scope", () => {
  const cur = { k: edit("k", 17.6, 18), u: val("u", 1) };
  const r = mergeValues(cur, [], { scope: "deck" });
  assert.deepEqual(r.values.k, cur.k);
  assert.equal("u" in r.values, false);
  assert.deepEqual(r.kept, ["k"]);
});

test("incoming that differs from an edited value's original reports sourceChanged", () => {
  const r = mergeValues({ k: edit("k", 17.6, 18) }, [val("k", 19)], { scope: "slide" });
  assert.deepEqual(r.sourceChanged, [{ key: "k", edited: 17.6, fileNow: 19 }]);
  assert.equal(r.values.k.value, 17.6);
});

test("deck scope drops unedited keys not in incoming; slide scope keeps them", () => {
  const cur = { a: val("a", 1), b: val("b", 2) };
  assert.deepEqual(Object.keys(mergeValues(cur, [val("a", 5)], { scope: "deck" }).values), ["a"]);
  const s = mergeValues(cur, [val("a", 5)], { scope: "slide" });
  assert.deepEqual(Object.keys(s.values).sort(), ["a", "b"]);
  assert.equal(s.values.b.value, 2);
});

test("derived values are recomputed after merge using edited inputs", () => {
  const cur = { x: edit("x", 20, 10) };
  const d = val("d", 0, { source: { kind: "derived", op: "sum", of: ["x", "y"] } });
  const r = mergeValues(cur, [val("x", 10), val("y", 5), d], { scope: "deck" });
  assert.equal(r.values.d.value, 25);
  assert.equal(r.values.x.value, 20);
});

test("edit made during generation still wins (current read at merge time)", () => {
  const before = { k: val("k", 18) };
  const incoming = [val("k", 18)];
  const atMergeTime = { k: edit("k", 17.6, 18) };
  assert.equal(mergeValues(before, incoming, { scope: "slide" }).values.k.value, 18);
  assert.equal(mergeValues(atMergeTime, incoming, { scope: "slide" }).values.k.value, 17.6);
});
