import test from "node:test";
import assert from "node:assert/strict";
import { msg } from "../i18n/errors";
import { assembleMarkdown, carryReferencedValues, completedTurns, dedupeByKey, otherSlideNotices, pickCharts, removeSlide, reportSlides, turnNotices } from "./turn";
import type { DeckChart, DeckValue } from "../../../../packages/deck/src/data";

const val = (key: string, value: number | string, extra: Partial<DeckValue> = {}): DeckValue => ({
  key, label: key, value, source: null, edited: null, ...extra,
});
const chart = (key: string, valueKeys: string[]): DeckChart => ({ key, type: "bar", categories: valueKeys, series: [{ name: "s", valueKeys }] });

test("dedupeByKey keeps the last item for each key", () => {
  const out = dedupeByKey([val("a", 1), val("b", 2), val("a", 3)]);
  assert.deepEqual(out.map((v) => [v.key, v.value]), [["b", 2], ["a", 3]]);
});

test("deck scope joins the slides with --- separators", () => {
  const md = assembleMarkdown("# old", ["# one", "## two"], null);
  assert.equal(md, "# one\n\n---\n\n## two\n");
  assert.deepEqual(reportSlides(md), ["# one", "## two"]);
});

test("slide scope replaces only the given page and keeps the rest", () => {
  const current = "# one\n\n---\n\n## two\n\n---\n\n## three\n";
  const md = assembleMarkdown(current, ["## TWO"], 1);
  assert.deepEqual(reportSlides(md), ["# one", "## TWO", "## three"]);
});

test("slide scope keeps frontmatter and inserts every returned slide in place", () => {
  const current = "---\ntitle: T\n---\n# one\n\n---\n\n## two\n";
  const md = assembleMarkdown(current, ["## a", "## b"], 0);
  assert.ok(md.startsWith("---\ntitle: T\n---\n"));
  assert.deepEqual(reportSlides(md), ["## a", "## b", "## two"]);
});

test("slide scope rejects an index outside the deck", () => {
  assert.throws(() => assembleMarkdown("# one", ["## x"], 3), { message: "slide.gone" });
});

test("removeSlide drops one page and keeps frontmatter", () => {
  const md = removeSlide("---\ntitle: T\n---\n# one\n\n---\n\n## two\n\n---\n\n## three\n", 1);
  assert.ok(md.startsWith("---\ntitle: T\n---\n"));
  assert.deepEqual(reportSlides(md), ["# one", "## three"]);
});

test("removeSlide keeps the last page and rejects a missing one", () => {
  assert.throws(() => removeSlide("# one", 0), { message: "slide.last" });
  assert.throws(() => removeSlide("# one\n\n---\n\n## two", 2), { said: msg("slide.missing", { n: 3 }) });
});

test("no slides is an error", () => {
  assert.throws(() => assembleMarkdown("# one", [], null), { message: "ai.noSlides" });
});

test("carryReferencedValues keeps unedited values the new deck still uses, following charts and derived inputs", () => {
  const current = {
    a: val("a", 1),
    b: val("b", 2),
    sum: val("sum", 3, { source: { kind: "derived", op: "sum", of: ["a", "b"] } }),
    c: val("c", 4),
    unused: val("unused", 5),
    edited: val("edited", 6, { edited: { by: "u", at: "t", original: 1 } }),
  };
  const charts = [chart("ch", ["c"])];
  const carried = carryReferencedValues(current, [val("new", 9)], "# {{v:sum}} {{v:new}} {{v:edited}}\n\n{{chart:ch}}", charts);
  assert.deepEqual(carried.map((v) => v.key).sort(), ["a", "b", "c", "sum"]);
});

test("carryReferencedValues lets incoming values win and follows their derived inputs", () => {
  const current = { a: val("a", 1), b: val("b", 2) };
  const incoming = [val("a", 10), val("g", 0, { source: { kind: "derived", op: "pct_change", of: ["a", "b"] } })];
  const carried = carryReferencedValues(current, incoming, "# {{v:g}}", []);
  assert.deepEqual(carried.map((v) => v.key), ["b"]);
});

test("pickCharts: incoming wins; deck scope keeps only charts the Markdown references", () => {
  const current = { old: chart("old", ["a"]), keep: chart("keep", ["a"]) };
  const incoming = [chart("keep", ["b"]), chart("fresh", ["c"])];
  const deck = pickCharts(current, incoming, "{{chart:keep}} {{chart:fresh}}", "deck");
  assert.deepEqual(Object.keys(deck).sort(), ["fresh", "keep"]);
  assert.deepEqual(deck.keep.series[0].valueKeys, ["b"]);
  const slide = pickCharts(current, incoming, "{{chart:fresh}}", "slide");
  assert.deepEqual(Object.keys(slide).sort(), ["fresh", "keep", "old"]);
});

test("turnNotices describes dropped, corrected and source-changed values and style problems in the reply's language", () => {
  const what = {
    labels: { a: "7月收入", b: "8月收入", c: "流失客户" },
    dropped: [{ key: "a", reason: msg("value.noSheet", { sheet: "月度汇总" }) }],
    corrected: [{ key: "b", from: 460, to: 465 }],
    sourceChanged: [{ key: "c", edited: 4, fileNow: 3 }],
    mismatched: [{ key: "a", claimed: "25%", shown: "300%" }],
    styleProblems: ["赋能", "emoji"],
  };
  assert.deepEqual(turnNotices(what, "zh"), [
    "「7月收入」没有采用：找不到工作表 月度汇总",
    "「8月收入」按来源文件改为 465（模型写的是 460）",
    "「流失客户」保留了手动修改的 4，来源文件里现在是 3",
    "「7月收入」按公式算出来是 300%，AI 自己算的是 25%，请核对",
    "文案里有不建议的写法：赋能、emoji",
  ]);
  assert.deepEqual(turnNotices(what, "en"), [
    "“7月收入” was left out: there is no sheet 月度汇总",
    "“8月收入” was changed to 465 as in the source file (the AI wrote 460)",
    "“流失客户” keeps your own edit, 4; the source file now has 3",
    "“7月收入” comes to 300% by its formula, but the AI worked out 25%; please check",
    "The text has wording we advise against: 赋能, emoji",
  ]);
});

test("turnNotices falls back to the key and is empty when nothing happened", () => {
  assert.deepEqual(turnNotices({ labels: {}, dropped: [], corrected: [], sourceChanged: [], mismatched: [], styleProblems: [] }, "zh"), []);
  assert.deepEqual(turnNotices({ labels: {}, dropped: [{ key: "x", reason: msg("value.notObject") }], corrected: [], sourceChanged: [], mismatched: [], styleProblems: [] }, "zh"), ["「x」没有采用：不是对象"]);
});

test("completedTurns keeps user+assistant pairs, skips failed turns and keeps the last N", () => {
  const u = (content: string) => ({ role: "user" as const, content });
  const a = (content: string) => ({ role: "assistant" as const, content });
  const msgs = [u("1"), a("r1"), u("failed"), u("2"), a("r2"), u("3"), a("r3"), u("pending")];
  assert.deepEqual(completedTurns(msgs, 10).map((m) => m.content), ["1", "r1", "2", "r2", "3", "r3"]);
  assert.deepEqual(completedTurns(msgs, 2).map((m) => m.content), ["2", "r2", "3", "r3"]);
});

test("otherSlideNotices names other pages that show a changed value, chart or derived value", () => {
  const before = {
    values: { a: val("a", 1, { label: "7月收入" }), b: val("b", 2), sum: val("sum", 3, { label: "合计", source: { kind: "derived", op: "sum", of: ["a", "b"] } }), same: val("same", 5) },
    charts: { ch: chart("ch", ["b"]), t: { ...chart("t", ["a"]), title: "趋势" } },
  };
  const after = {
    values: { ...before.values, a: val("a", 10, { label: "7月收入" }), sum: { ...before.values.sum, value: 12 } },
    charts: { ...before.charts, t: { ...chart("t", ["a", "b"]), title: "趋势" } },
  };
  const slides = ["# {{v:a}}", "## new {{v:a}} {{v:same}}", "## {{v:sum}}", "{{chart:t}}", "{{v:same}} {{chart:ch}}"];
  assert.deepEqual(otherSlideNotices({ slides, written: [1, 2], before, after }, "zh"), [
    "「7月收入」也出现在第 1、4 页，已一并更新",
    "「合计」也出现在第 3 页，已一并更新",
    "「趋势」也出现在第 4 页，已一并更新",
  ]);
  assert.equal(otherSlideNotices({ slides, written: [1, 2], before, after }, "en")[0], "“7月收入” is also shown on these slides, now updated too: 1, 4");
});

test("otherSlideNotices is empty when nothing shared changed", () => {
  const data = { values: { a: val("a", 1) }, charts: {} };
  assert.deepEqual(otherSlideNotices({ slides: ["{{v:a}}", "x"], written: [1, 2], before: data, after: { values: { a: val("a", 1), n: val("n", 2) }, charts: {} } }, "en"), []);
});

// The studio's Markdown panel edits one slide with these helpers; decks made before the merge open with frontmatter.
test("markdown with frontmatter: slide indices match the renderer and one-slide edits keep the rest", async () => {
  const { buildDeck } = await import("../../../../packages/deck/src/index");
  const md = [
    "---", "title: T", "lang: en", "---", "", "<!-- .class: cover -->", "# T", "", "For B", "",
    "---", "", "## Why us", "", "- one {{src: catalog.pdf p.2}}", "- two", "",
    "---", "", "<!-- .class: split -->", "## Products", "", "### A", "x", "", "### B", "[[待补充: E0]]", "",
    "---", "", "## Contact", "", "R", "", "???", "notes",
  ].join("\n");
  const render = (src: string) => buildDeck(src, { for: "studio", meta: { title: "T", lang: "en", theme: "vault" }, themeCss: () => "" });
  const slides = reportSlides(md);
  assert.equal(slides.length, render(md).slides);
  assert.equal(render(assembleMarkdown(md, [slides[1]], 1)).html, render(md).html);
  const next = assembleMarkdown(md, ["## New page\n\ntext "], 2);
  assert.ok(next.startsWith(md.slice(0, md.indexOf("\n---\n", 4) + 5)), "frontmatter kept");
  assert.equal(reportSlides(next)[2], "## New page\n\ntext");
  assert.deepEqual(reportSlides(next).filter((_, i) => i !== 2), slides.filter((_, i) => i !== 2));
});
