import test from "node:test";
import assert from "node:assert/strict";
import { prepareSources, SourceOverflowError, sourcesText } from "./source-text";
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

test("total text over maxChars is refused with the overflowing file name instead of truncated", () => {
  const big = (id: string, name: string, ch: string) => ({ id, name, pages: [{ page: 1, text: ch.repeat(800) }], sheets: null });
  assert.equal(sourcesText([big("a", "a.pdf", "甲")], 1000).includes("甲".repeat(800)), true);
  assert.throws(() => sourcesText([big("a", "a.pdf", "甲"), big("b", "b.pdf", "乙")], 1000), (e: unknown) => e instanceof SourceOverflowError && e.said.code === "source.tooLong");
  const over = prepareSources([big("a", "a.pdf", "甲"), big("b", "b.pdf", "乙")], 1000);
  assert.equal(over.ok, false);
  if (!over.ok) assert.equal(over.overflow.name, "b.pdf");
});

test("duplicate files are deduplicated before checking the limit", () => {
  const same = (id: string, name: string) => ({ id, name, pages: [{ page: 1, text: "字".repeat(800) }], sheets: null });
  const text = sourcesText([same("a", "a.pdf"), same("b", "a-copy.pdf")], 1000);
  assert.match(text, /<file id="a"/);
  assert.doesNotMatch(text, /<file id="b"/);
});

test("uploaded images without extracted text are marked image=\"yes\" and not reported as (empty)", () => {
  const photo: SourceFile = { id: "img-1", name: "product.jpg", kind: "image", pages: [], sheets: null };
  const photo2: SourceFile = { id: "img-2", name: "factory.jpg", kind: "image", pages: [], sheets: null };
  const text = sourcesText([photo, photo2]);
  assert.match(text, /<file id="img-1" name="product\.jpg" image="yes">/);
  assert.match(text, /<file id="img-2" name="factory\.jpg" image="yes">/);
  assert.doesNotMatch(text, /\(empty\)/);
});
