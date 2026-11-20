import test from "node:test";
import assert from "node:assert/strict";
import { applyManualEdit, markFailedTurns, parseEditInput, parseSse, previewMarkdown, slideValueKeys, streamingData } from "./studio";
import type { DeckData, DeckValue } from "../../../../packages/deck/src/data";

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

test("applyManualEdit drops the stored display text so the new value shows", () => {
  const values = { p: val("p", 18, { unit: "%", display: "18%" }) };
  const out = applyManualEdit(values, "p", 17.6, "u1", "2026-11-20T00:00:00.000Z");
  assert.equal(out.p.display, undefined);
  assert.equal(out.p.value, 17.6);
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
