import test from "node:test";
import assert from "node:assert/strict";
import { dollars, newWords, receiptText, wordsIn } from "./receipt";
import { readOf } from "./slides/source-text";

test("words are counted as Word counts them, in any mix of scripts", () => {
  assert.equal(wordsIn("保温杯 500ml，不锈钢").length, 3 + 1 + 3);
  assert.equal(wordsIn("It's a well-known price: USD 1,234.50.").length, 6);
  assert.equal(wordsIn("Größe für Привет 안녕하세요").length, 4);
  assert.equal(wordsIn(" — … ·").length, 0);
  assert.equal(newWords("The red bike is new", "The blue bike"), 3);
  assert.equal(newWords("new new", "new"), 1, "a word written twice where it stood once is one more");
});

test("a receipt says what was read, written, taken and left, and leaves out what did not happen", () => {
  const r = { files: 3, read: 21_000, wrote: 1200, micros: 820_000, left: 7_580_000 };
  assert.equal(receiptText(r, "zh"), "读了 3 份材料共 2.1 万字，写出 1200 字。本次扣 $0.82，扣后余额 $7.58。");
  assert.equal(receiptText(r, "en"), "Read 3 files (21,000 words), wrote 1,200 words. This took $0.82 from your balance and left $7.58.");
  assert.equal(receiptText({ ...r, files: 0, read: 0, wrote: 1 }, "en"), "Wrote 1 word. This took $0.82 from your balance and left $7.58.");
  assert.equal(receiptText({ ...r, files: 0, read: 0, wrote: 0 }, "zh"), "本次扣 $0.82，扣后余额 $7.58。");
});

test("amounts", () => {
  assert.deepEqual([0, 4_999, 5_000, 1_234_567_890, -290_125].map((n) => dollars(n)), ["$0.00", "<$0.01", "$0.01", "$1,234.57", "−$0.29"]);
  assert.deepEqual([-290_125, 4_709_875, 10].map((n) => dollars(n, 4)), ["−$0.2901", "$4.7099", "<$0.0001"]);
});

test("what was read counts the deduplicated files with words in full", () => {
  const file = (text: string) => ({ id: "f", pages: [{ page: 1, text }], sheets: null });
  assert.deepEqual(readOf([file("three small words"), file("")]), { files: 1, read: 3 });
  assert.deepEqual(readOf([{ id: "s", pages: [], sheets: [{ name: "A", range: "A1:B1", truncated: false, cells: { A1: { v: "Cup", t: "s" }, B1: { v: 2, t: "n" } } }] }]), { files: 1, read: 2 });
  assert.deepEqual(readOf([file("one two"), file("one two"), file("three")]), { files: 2, read: 3 });
});
