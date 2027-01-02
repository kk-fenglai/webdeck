import test from "node:test";
import assert from "node:assert/strict";
import { lockProtected } from "./protect";

test("data placeholders survive translation untouched", () => {
  const locked: string[] = [];
  const text = lockProtected("收入 {{v:rev_q3}} 来源 {{src: 财报.xlsx}}", locked);
  assert.equal(text, "收入 ⟦0⟧ 来源 ⟦1⟧");
  assert.deepEqual(locked, ["{{v:rev_q3}}", "{{src: 财报.xlsx}}"]);
});

test("a chart placeholder is one locked token", () => {
  const locked: string[] = [];
  assert.equal(lockProtected("{{chart:trend_2026}}", locked), "⟦0⟧");
  assert.deepEqual(locked, ["{{chart:trend_2026}}"]);
});

test("stored image tags survive translation untouched", () => {
  const locked: string[] = [];
  assert.equal(lockProtected('<img data-wd-img="img-123" alt="产品照片">', locked), "⟦0⟧");
  assert.deepEqual(locked, ['<img data-wd-img="img-123" alt="产品照片">']);
});
