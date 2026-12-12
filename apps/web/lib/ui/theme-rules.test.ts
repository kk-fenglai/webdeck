import test from "node:test";
import assert from "node:assert/strict";
import { themeViolations } from "./theme-rules";

test("flags old palette tokens", () => {
  const v = themeViolations(`<div className="bg-paper text-ink border-flame">`);
  assert.deepEqual(v.map((x) => x.match), ["bg-paper", "text-ink", "border-flame"]);
  assert.ok(v.every((x) => x.rule === "old-token"));
});
test("flags colors outside the ten", () => {
  assert.deepEqual(themeViolations(`style={{ color: "#16140f" }}`).map((x) => x.match), ["#16140f"]);
  assert.deepEqual(themeViolations(`bg-[#e8692e] text-black`).map((x) => x.match), ["#e8692e", "text-black"]);
});
test("flags Tailwind palette colours and opacity modifiers on tokens", () => {
  assert.deepEqual(themeViolations(`text-red-600 bg-gray-100 hover:bg-text/85 border-line/50`).map((x) => x.match), ["text-red-600", "bg-gray-100", "bg-text/85", "border-line/50"]);
});
test("allows the ten colors and new tokens", () => {
  assert.deepEqual(themeViolations(`bg-surface hover:bg-hover text-muted border-line-strong bg-[#f3f3f3] rgba(0,0,0,0.1) bg-white text-white`), []);
});
test("flags old font utilities", () => {
  assert.deepEqual(themeViolations(`font-serif font-mono font-display h-serif`).map((x) => x.rule), ["old-font", "old-font", "old-font", "old-font"]);
});
test("reports 1-based line numbers", () => {
  assert.equal(themeViolations("ok\nbg-sand")[0].line, 2);
});
