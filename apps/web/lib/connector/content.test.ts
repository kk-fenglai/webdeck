import test from "node:test";
import assert from "node:assert/strict";
import { ConnectorError, contentProblem, mergeData, MAX_SLIDES } from "./content";

const empty = { values: {}, charts: {} };

test("values from Claude are marked as such, and a calculated one keeps its formula", () => {
  const data = mergeData(empty, [
    { key: "qty", label: "Units", value: 168 },
    { key: "price", label: "Price", value: 899, unit: "元" },
    { key: "amount", label: "Amount", value: 0, unit: "元", derived: { op: "product", of: ["qty", "price"] } },
  ]);
  assert.equal(data.values.qty.origin, "claude");
  assert.equal(data.values.qty.source, null);
  assert.deepEqual(data.values.amount.source, { kind: "derived", op: "product", of: ["qty", "price"] });
  assert.equal(data.values.amount.value, 151032, "the server works the number out, whatever Claude passed");
});
test("passing a value again replaces it; the others stay", () => {
  const first = mergeData(empty, [{ key: "a", label: "A", value: 1 }, { key: "b", label: "B", value: 2 }]);
  const next = mergeData(first, [{ key: "a", label: "A", value: 5 }]);
  assert.equal(next.values.a.value, 5);
  assert.equal(next.values.b.value, 2);
  assert.equal(first.values.a.value, 1, "the earlier data is not changed in place");
});
test("a bad key or op is refused with a message Claude can act on", () => {
  assert.throws(() => mergeData(empty, [{ key: "Bad Key", label: "x", value: 1 }]), ConnectorError);
  assert.throws(() => mergeData(empty, [{ key: "x", label: "x", value: 1, derived: { op: "times" as never, of: [] } }]), /unknown op/);
});

test("content that would not render as written is refused", () => {
  const data = mergeData(empty, [{ key: "a", label: "A", value: 1 }], [{ key: "c", type: "bar", categories: ["x"], series: [{ name: "s", valueKeys: ["a"] }] }]);
  assert.equal(contentProblem(["# Title", "## {{v:a}} and\n\n{{chart:c}}"], data), null);
  assert.match(contentProblem([], data)!, /at least one slide/);
  assert.match(contentProblem(Array(MAX_SLIDES + 1).fill("## x"), data)!, /at most 60/);
  assert.match(contentProblem(["## {{v:nope}}"], data)!, /no value "nope"/);
  assert.match(contentProblem(["## x\n\n{{chart:nope}}"], data)!, /no chart "nope"/);
  assert.match(contentProblem(["## a\n\n---\n\n## b"], data)!, /split it in two/);
  assert.equal(contentProblem(["## code\n\n```\n---\n```"], data), null, "a rule inside a code block is not a separator");
});
test("a chart or a formula that points at a missing value is refused", () => {
  const chart = mergeData(empty, [], [{ key: "c", type: "bar", categories: ["x", "y"], series: [{ name: "s", valueKeys: ["a"] }] }]);
  assert.match(contentProblem(["## x"], chart)!, /one value key per category/);
  const derived = mergeData(empty, [{ key: "t", label: "T", value: 0, derived: { op: "sum", of: ["gone"] } }]);
  assert.match(contentProblem(["## x"], derived)!, /derived from "gone"/);
});
