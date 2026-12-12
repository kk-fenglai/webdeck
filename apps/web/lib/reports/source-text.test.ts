import test from "node:test";
import assert from "node:assert/strict";
import { SOURCE_TRUNCATED, sourcesText } from "./source-text";
import { sheetsToPrompt } from "../extract/sheets";
import type { SourceFile } from "./sources";

const sheets = [{ name: "月报", range: "A1:B1", truncated: false, cells: { A1: { v: "收入", t: "s" as const }, B1: { v: 515, t: "n" as const } } }];

test("a spreadsheet is sent once, as cells, not again as page text", () => {
  const f: SourceFile = { id: "x", pages: [{ page: 1, text: sheetsToPrompt(sheets) }], sheets };
  const text = sourcesText([f]);
  assert.equal(text.split("B1=515").length - 1, 1);
  assert.doesNotMatch(text, /\[page 1\]/);
});

test("documents send their pages", () => {
  const text = sourcesText([{ id: "d", pages: [{ page: 2, text: "本月营收 515 万元" }], sheets: null }]);
  assert.match(text, /<file id="d">\n\[page 2\]\n本月营收 515 万元\n<\/file>/);
  assert.equal(sourcesText([]), "(no source files)");
});

test("total text is capped with a marker the model is told about", () => {
  const big = (id: string) => ({ id, pages: [{ page: 1, text: "字".repeat(800) }], sheets: null });
  const text = sourcesText([big("a"), big("b")], 1000);
  assert.ok(text.length <= 1000 + SOURCE_TRUNCATED.length + 80);
  assert.ok(text.includes(SOURCE_TRUNCATED));
  assert.match(text, /<file id="a">/);
  assert.ok(text.trimEnd().endsWith("</file>"));
  assert.ok(!sourcesText([big("a")], 1000).includes(SOURCE_TRUNCATED));
  const exact = sourcesText([big("a"), big("b"), big("c")], 809);
  assert.ok(exact.endsWith(SOURCE_TRUNCATED), "files left out after an exactly full budget are marked too");
});
