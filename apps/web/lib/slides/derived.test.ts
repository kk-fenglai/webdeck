import test from "node:test";
import assert from "node:assert/strict";
import { computeDerived, formatValue, type DerivedOp, type DeckValue } from "../../../../packages/deck/src/data";
import { checkDerived } from "./derived";

const val = (key: string, value: number, unit?: string): DeckValue => ({ key, label: key, value, ...(unit ? { unit } : {}), source: null, edited: null });
const der = (key: string, value: number, op: DerivedOp, of: string[], unit?: string): DeckValue => ({ ...val(key, value, unit), source: { kind: "derived", op, of } });

/** What the slide shows for `v` over 12 new customers and 3 deals, and whether it was reported. */
function shown(v: DeckValue) {
  const inputs = [val("new", 12, "个"), val("won", 3, "单")];
  const r = checkDerived([...inputs, v], {});
  const all = computeDerived(Object.fromEntries(r.values.map((x) => [x.key, x])));
  return [formatValue(all[v.key]), r.mismatched.length];
}

test("a share written with the wrong op or order shows the share the model worked out", () => {
  assert.deepEqual(shown(der("rate", 25, "pct_change", ["new", "won"], "%")), ["25%", 0]);
  assert.deepEqual(shown(der("rate", 0.25, "pct_change", ["new", "won"], "%")), ["25%", 0]);
  assert.deepEqual(shown(der("rate", 25, "ratio", ["new", "won"], "%")), ["25%", 0]);
  assert.deepEqual(shown(der("gap", 9, "diff", ["won", "new"])), ["9", 0]);
});

test("a formula that gives the model's own result is left alone", () => {
  assert.deepEqual(shown(der("rate", 25, "ratio", ["won", "new"], "%")), ["25%", 0]);
  assert.deepEqual(shown(der("up", 300, "pct_change", ["new", "won"], "%")), ["300%", 0]);
  assert.deepEqual(shown(der("down", -75, "pct_change", ["won", "new"], "%")), ["-75%", 0]);
  assert.deepEqual(shown(der("total", 15, "sum", ["new", "won"])), ["15", 0]);
});

test("a result no reading gives is computed from the formula and reported", () => {
  const r = checkDerived([val("a", 12), val("b", 3), der("rate", 40, "ratio", ["b", "a"], "%")], {});
  assert.deepEqual(r.mismatched, [{ key: "rate", claimed: "40%", shown: "25%" }]);
  assert.deepEqual(r.values[2].source, { kind: "derived", op: "ratio", of: ["b", "a"] });
});

test("one wrong input is reported once, not again for everything built on it", () => {
  const r = checkDerived([val("a", 12), val("b", 3), der("s", 20, "sum", ["a", "b"]), der("t", 40, "sum", ["s", "s"])], {});
  assert.deepEqual(r.mismatched.map((m) => m.key), ["s"]);
});

test("values already in the deck are inputs, and a rounded result still agrees", () => {
  const known = { q3: val("q3", 1400), q2: val("q2", 1248) };
  assert.deepEqual(checkDerived([der("up", 12, "pct_change", ["q3", "q2"], "%")], known).mismatched, []);
  assert.deepEqual(checkDerived([der("up", 12, "pct_change", ["q3", "gone"], "%")], known).mismatched, []);
});
