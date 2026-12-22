import test from "node:test";
import assert from "node:assert/strict";
import { applyManualEdit, editText, originalText, isPercentFraction, markFailedTurns, parseEditInput, parseSse, previewMarkdown, slideValueKeys, streamingData } from "./studio";
import { formatValue, type DeckData, type DeckValue } from "../../../../packages/deck/src/data";

const val = (key: string, value: number | string, extra: Partial<DeckValue> = {}): DeckValue => ({
  key, label: key, value, source: { kind: "cell", fileId: "f1", sheet: "S", cell: "B1" }, edited: null, ...extra,
});
const derived = (key: string, op: "sum" | "pct_change", of: string[], value: number | string = ""): DeckValue =>
  val(key, value, { source: { kind: "derived", op, of } });

const data: DeckData = {
  values: {
    a: val("a", 1), b: val("b", 2), c: val("c", 3),
    total: derived("total", "sum", ["a", "b"], 3),
    growth: derived("growth", "pct_change", ["total", "c"], 0),
  },
  charts: { ch: { key: "ch", type: "bar", categories: ["x", "y"], series: [{ name: "s", valueKeys: ["b", "c"] }] } },
};

test("slideValueKeys: direct refs, then chart keys, then derived inputs, each once", () => {
  const md = "## {{v:growth}} and {{v:a}} again {{v:a}}\n\n{{chart:ch}}";
  assert.deepEqual(slideValueKeys(md, data), [
    { key: "growth", via: "text" },
    { key: "a", via: "text" },
    { key: "b", via: "chart" },
    { key: "c", via: "chart" },
    { key: "total", via: "formula" },
  ]);
});

test("slideValueKeys: unknown keys are listed so the panel can flag them", () => {
  assert.deepEqual(slideValueKeys("{{v:nope}} {{chart:gone}}", data), [{ key: "nope", via: "text" }]);
});

test("applyManualEdit records who, when and the first original, and recomputes derived values", () => {
  const once = applyManualEdit(data.values, "a", 10, "u1", "2026-11-20T01:00:00.000Z");
  assert.deepEqual(once.a.edited, { by: "u1", at: "2026-11-20T01:00:00.000Z", original: 1 });
  assert.equal(once.a.value, 10);
  assert.equal(once.total.value, 12);
  assert.equal(once.growth.value, 300);
  const twice = applyManualEdit(once, "a", 11, "u2", "2026-11-20T02:00:00.000Z");
  assert.deepEqual(twice.a.edited, { by: "u2", at: "2026-11-20T02:00:00.000Z", original: 1 });
  assert.equal(twice.total.value, 13);
  assert.equal(data.values.a.value, 1, "input is not mutated");
});

test("applyManualEdit drops a non-percent display text so the new value shows", () => {
  const values = { p: val("p", 1234.5, { display: "1,234.5" }) };
  const out = applyManualEdit(values, "p", 1300, "u1", "2026-11-20T00:00:00.000Z");
  assert.equal(out.p.display, undefined);
  assert.equal(out.p.value, 1300);
});

test("percent cell: 0.18 shown as 18% is edited as 17% and stays a percentage", () => {
  const values = {
    share: val("share", 0.18, { display: "18%" }),
    base: val("base", 1000),
    part: derived("part", "sum", ["share", "base"]),
  };
  assert.equal(isPercentFraction(values.share), true);
  assert.equal(editText(values.share), "18%");
  const typed = parseEditInput("17%", values.share);
  assert.equal(typed, 0.17);
  assert.equal(parseEditInput("17", values.share), 0.17);
  const out = applyManualEdit(values, "share", typed as number, "u1", "2026-11-20T00:00:00.000Z");
  assert.equal(out.share.value, 0.17);
  assert.equal(out.share.display, "17%");
  assert.equal(formatValue(out.share), "17%");
  assert.deepEqual(out.share.edited, { by: "u1", at: "2026-11-20T00:00:00.000Z", original: 0.18 });
  assert.equal(originalText(out.share), "18%");
  assert.equal(originalText(applyManualEdit({ m: val("m", 515, { unit: "万元" }) }, "m", 600, "u1", "t").m), "515万元");
  assert.equal(out.part.value, 1000.17, "derived values still compute from the number");
  const precise = applyManualEdit({ r: val("r", 0.125, { display: "12.5%" }) }, "r", 0.1375, "u1", "t");
  assert.equal(precise.r.display, "13.75%", "the display shows exactly what was typed");
});

test("percent cell with a rounded display: 0.1823 shown 18% is edited as 17%", () => {
  const cell = val("m", 0.1823, { display: "18%" });
  assert.equal(isPercentFraction(cell), true);
  assert.equal(editText(cell), "18%");
  const typed = parseEditInput("17%", cell);
  assert.equal(typed, 0.17);
  const out = applyManualEdit({ m: cell }, "m", typed as number, "u1", "t");
  assert.equal(out.m.display, "17%");
  assert.equal(originalText(out.m), "18.23%");
  assert.equal(isPercentFraction(val("x", 0.19, { display: "18%" })), false, "more than half a unit away is not the same number");
});

test("percent cell 0.18/18%: 17.5% keeps its decimal, then 16% is still a percent edit", () => {
  const first = applyManualEdit({ m: val("m", 0.18, { display: "18%" }) }, "m", parseEditInput("17.5%", val("m", 0.18, { display: "18%" })) as number, "u1", "t");
  assert.equal(first.m.value, 0.175);
  assert.equal(first.m.display, "17.5%");
  assert.equal(isPercentFraction(first.m), true);
  assert.equal(editText(first.m), "17.5%");
  const typed = parseEditInput("16%", first.m);
  assert.equal(typed, 0.16);
  const second = applyManualEdit(first, "m", typed as number, "u2", "t2");
  assert.equal(second.m.display, "16%");
  assert.equal(second.m.edited?.original, 0.18);
  assert.equal(originalText(second.m), "18%");
});

test("percent cell with one decimal: 0.1823 shown 18.2%", () => {
  const cell = val("m", 0.1823, { display: "18.2%" });
  assert.equal(isPercentFraction(cell), true);
  assert.equal(isPercentFraction(val("x", 0.1830, { display: "18.2%" })), false);
  const typed = parseEditInput("17.9%", cell);
  assert.equal(typed, 0.179);
  const out = applyManualEdit({ m: cell }, "m", typed as number, "u1", "t");
  assert.equal(out.m.display, "17.9%");
  assert.equal(formatValue(out.m), "17.9%");
});

test("parseEditInput for a value: accepts its unit and commas, rejects text for numbers", () => {
  const money = val("m", 420, { unit: "万元" });
  assert.equal(editText(money), "420万元");
  assert.equal(parseEditInput("600万元", money), 600);
  assert.equal(parseEditInput("1,234", money), 1234);
  assert.equal(parseEditInput("约 600", money), null);
  assert.equal(parseEditInput("18", val("pts", 12, { unit: "%" })), 18);
  assert.equal(parseEditInput("18%", val("pts", 12, { unit: "%" })), 18);
  assert.equal(parseEditInput("华东", val("region", "华南")), "华东");
});

test("applyManualEdit refuses text for a number value", () => {
  assert.throws(() => applyManualEdit(data.values, "a", "17%", "u1", "t"), /请输入数字/);
});

test("applyManualEdit refuses derived and unknown keys", () => {
  assert.throws(() => applyManualEdit(data.values, "total", 5, "u1", "t"), /只读/);
  assert.throws(() => applyManualEdit(data.values, "zzz", 5, "u1", "t"), /不存在/);
});

test("parseEditInput: numbers (with thousands commas) become numbers, the rest stays text", () => {
  assert.equal(parseEditInput(" 1,234.5 "), 1234.5);
  assert.equal(parseEditInput("-3"), -3);
  assert.equal(parseEditInput("约 18%"), "约 18%");
  assert.equal(parseEditInput("  "), null);
});

test("markFailedTurns: a user message without a following assistant message failed", () => {
  const out = markFailedTurns([
    { role: "user", content: "1" }, { role: "assistant", content: "ok" },
    { role: "user", content: "2" },
    { role: "user", content: "3" }, { role: "assistant", content: "ok" },
    { role: "user", content: "4" },
  ]);
  assert.deepEqual(out.map((m) => m.failed), [false, false, true, false, false, true]);
});

test("previewMarkdown: deck turns show streamed slides once any arrived; slide turns splice in place", () => {
  const base = "---\ntitle: x\n---\n# one\n\n---\n\n# two\n\n---\n\n# three\n";
  assert.equal(previewMarkdown(base, [], null), base);
  assert.equal(previewMarkdown(base, ["# a", "# b"], null), "# a\n\n---\n\n# b\n");
  assert.equal(previewMarkdown(base, [], 1), base);
  assert.equal(previewMarkdown(base, ["# TWO"], 1), "---\ntitle: x\n---\n# one\n\n---\n\n# TWO\n\n---\n\n# three\n");
});

test("streamingData: incoming values show at once, manual edits still win, derived recomputed", () => {
  const edited = { ...data.values, a: val("a", 9, { edited: { by: "u", at: "t", original: 1 } }) };
  const out = streamingData({ values: edited, charts: data.charts }, [val("a", 100), val("b", 5)], []);
  assert.equal(out.values.a.value, 9);
  assert.equal(out.values.b.value, 5);
  assert.equal(out.values.total.value, 14);
});

test("parseSse: complete frames out, partial frame kept", () => {
  const r = parseSse('event: slide\ndata: {"index":0}\n\nevent: data\ndata: {"a":1}\n\nevent: rep');
  assert.deepEqual(r.events, [{ event: "slide", data: '{"index":0}' }, { event: "data", data: '{"a":1}' }]);
  assert.equal(r.rest, "event: rep");
  assert.deepEqual(parseSse(r.rest + 'ly\ndata: {"t":"x"}\n\n').events, [{ event: "reply", data: '{"t":"x"}' }]);
});
