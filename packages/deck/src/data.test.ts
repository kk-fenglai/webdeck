import test from "node:test";
import assert from "node:assert/strict";
import { computeDerived, dropRepeatedUnit, formatValue, isMissing, type DeckValue, type DerivedOp } from "./data";

function val(key: string, value: number | string): DeckValue {
  return { key, label: key, value, source: null, edited: null };
}
function der(key: string, op: DerivedOp, of: string[], unit?: string): DeckValue {
  return { ...val(key, 0), unit, source: { kind: "derived", op, of } };
}

test("pct_change computes from referenced values", () => {
  const out = computeDerived({
    a: val("a", 118),
    b: val("b", 100),
    g: { ...val("g", 0), unit: "%", source: { kind: "derived", op: "pct_change", of: ["a", "b"] } },
  });
  assert.equal(out.g.value, 18);
});

test("pct_change keeps one decimal", () => {
  const out = computeDerived({ a: val("a", 10), b: val("b", 3), g: der("g", "pct_change", ["a", "b"]) });
  assert.equal(out.g.value, 233.3);
});

test("sum / diff / ratio / avg", () => {
  const base = { a: val("a", 1), b: val("b", 2), c: val("c", 3), x: val("x", 5), y: val("y", 2), p: val("p", 1), q: val("q", 4), m: val("m", 2), n: val("n", 4) };
  const out = computeDerived({
    ...base,
    s: der("s", "sum", ["a", "b", "c"]),
    d: der("d", "diff", ["x", "y"]),
    r: der("r", "ratio", ["p", "q"]),
    v: der("v", "avg", ["m", "n"]),
  });
  assert.equal(out.s.value, 6);
  assert.equal(out.d.value, 3);
  assert.equal(out.r.value, 0.25);
  assert.equal(out.v.value, 3);
});

test("derived of a derived resolves in dependency order", () => {
  const out = computeDerived({
    d: der("d", "diff", ["c", "a"]),
    c: der("c", "sum", ["a", "b"]),
    a: val("a", 4),
    b: val("b", 6),
  });
  assert.equal(out.c.value, 10);
  assert.equal(out.d.value, 6);
});

test("missing or non-numeric input yields value '' and leaves others intact", () => {
  const out = computeDerived({
    a: val("a", 1),
    t: val("t", "text"),
    m: der("m", "sum", ["a", "nope"]),
    n: der("n", "sum", ["a", "t"]),
    ok: der("ok", "sum", ["a", "a"]),
  });
  assert.equal(out.m.value, "");
  assert.equal(out.n.value, "");
  assert.equal(out.ok.value, 2);
  assert.equal(out.a.value, 1);
  assert.equal(out.t.value, "text");
});

test("division by zero yields ''", () => {
  const out = computeDerived({ a: val("a", 1), z: val("z", 0), r: der("r", "ratio", ["a", "z"]), g: der("g", "pct_change", ["a", "z"]) });
  assert.equal(out.r.value, "");
  assert.equal(out.g.value, "");
});

test("cycle does not hang: both keys become ''", () => {
  const out = computeDerived({ a: der("a", "sum", ["b"]), b: der("b", "sum", ["a"]) });
  assert.equal(out.a.value, "");
  assert.equal(out.b.value, "");
});

test("does not mutate its input", () => {
  const input = { a: val("a", 1), s: der("s", "sum", ["a"]) };
  computeDerived(input);
  assert.equal(input.s.value, 0);
});

test("formatValue uses display when present, else value + unit", () => {
  assert.equal(formatValue({ ...val("x", 18), unit: "%" }), "18%");
  assert.equal(formatValue({ ...val("x", 0.18), display: "18%" }), "18%");
  assert.equal(formatValue({ ...val("x", 1234567), unit: "万元" }), "1,234,567万元");
  assert.equal(formatValue(val("x", "")), "");
});

test("a unit in Latin letters stands apart from its number", () => {
  assert.equal(formatValue({ ...val("x", 50), unit: "tables" }), "50 tables");
  assert.equal(formatValue({ ...val("x", 320), unit: "USD/table" }), "320 USD/table");
  assert.equal(formatValue({ ...val("x", 45), unit: " days" }), "45 days");
  assert.equal(formatValue({ ...val("x", 3.2), unit: "M" }), "3.2M");
  assert.equal(formatValue({ ...val("x", 40), unit: "天" }), "40天");
});

test("a unit written again after its value is dropped, a word that only starts like it is not", () => {
  const after = (unit: string, text: string) => dropRepeatedUnit({ ...val("x", 30), unit }, text);
  assert.equal(after("个", " 个"), "");
  assert.equal(after("个", " 个，交期另议"), "，交期另议");
  assert.equal(after("天", " 天交货"), "交货");
  assert.equal(after("天", " 天内交货"), "内交货");
  assert.equal(after("万元", "万元左右"), "左右");
  assert.equal(after("个", " 个性化方案"), " 个性化方案");
  assert.equal(after("元", "元旦发货"), "元旦发货");
  assert.equal(after("days", " days after order"), " after order");
  assert.equal(after("USD", " usd/table"), "/table");
  assert.equal(after("day", " days"), " days");
  assert.equal(after("%", "%"), "");
  assert.equal(after("", " 个"), " 个");
  assert.equal(dropRepeatedUnit({ ...val("x", 0.18), display: "18%" }, "% 的客户"), " 的客户");
});

test("derived values never keep a stored display", () => {
  const out = computeDerived({ a: val("a", 1), b: val("b", 2), s: { ...der("s", "sum", ["a", "b"], "万元"), display: "999万元" } });
  assert.equal(out.s.display, undefined);
  assert.equal(formatValue(out.s), "3万元");
});

test("derived percent display: ratio with unit % shows the fraction as a percentage", () => {
  const out = computeDerived({ p: val("p", 1), q: val("q", 4), r: der("r", "ratio", ["p", "q"], "%") });
  assert.equal(out.r.value, 0.25);
  assert.equal(formatValue(out.r), "25%");
});

test("derived percent display: diff of percent fractions with unit % shows a percentage", () => {
  const out = computeDerived({
    a: { ...val("a", 0.18), display: "18%" },
    b: { ...val("b", 0.15), display: "15%" },
    d: der("d", "diff", ["a", "b"], "%"),
  });
  assert.equal(formatValue(out.d), "3%");
});

test("derived in points (pct_change, or inputs in points) shows value + unit, no display", () => {
  const out = computeDerived({
    a: { ...val("a", 18), unit: "%" },
    b: { ...val("b", 15), unit: "%" },
    d: der("d", "diff", ["a", "b"], "%"),
    x: val("x", 118),
    y: val("y", 100),
    g: { ...der("g", "pct_change", ["x", "y"], "%"), display: "40%" },
  });
  assert.equal(out.d.display, undefined);
  assert.equal(formatValue(out.d), "3%");
  assert.equal(out.g.display, undefined);
  assert.equal(formatValue(out.g), "18%");
});

test("isMissing is a plain boolean: a defined value with an empty result is still a value", () => {
  const empty = val("k", "");
  assert.equal(isMissing(empty), true);
  if (isMissing(empty)) assert.equal(empty.key, "k"); // fails to typecheck while isMissing narrows to undefined
});

test("product multiplies its inputs: quantity times unit price", () => {
  const out = computeDerived({ qty: val("qty", 168), price: val("price", 899), amount: der("amount", "product", ["qty", "price"], "元") });
  assert.equal(out.amount.value, 151032);
  assert.equal(formatValue(out.amount), "151,032元");
});

test("a year has no thousands separator, a quantity keeps it", () => {
  const shown = (value: number, unit?: string) => formatValue({ ...val("x", value), unit });
  assert.deepEqual([shown(2018), shown(1900), shown(2099), shown(2018, "年"), shown(2026, " 年度")], ["2018", "1900", "2099", "2018年", "2026年度"]);
  assert.deepEqual([shown(2000, "pcs"), shown(2000, "元"), shown(1899), shown(2100), shown(2018.5), shown(12000, "年")], ["2,000 pcs", "2,000元", "1,899", "2,100", "2,018.5", "12,000年"]);
});
