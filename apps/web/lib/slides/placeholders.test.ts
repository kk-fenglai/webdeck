import test from "node:test";
import assert from "node:assert/strict";
import { htmlPlaceholders, slidePlaceholders } from "./placeholders";

const NONE = { values: {}, charts: {} };

test("placeholders are counted with the pages they are on, speaker notes left out", () => {
  const md = [
    "<!-- .class: cover -->\n# 报价\n\n[[待补充：联系人]] · [[To confirm: phone]]",
    "## 价格\n\n- 单价 180\n\n???\n[[待补充：底价]]",
    "## 交期\n\n- [[TODO]]",
  ].join("\n\n---\n\n");
  assert.deepEqual(slidePlaceholders(md, NONE), { total: 3, pages: [1, 3] });
  assert.deepEqual(slidePlaceholders("# 好了\n\n[官网](https://a.b)", NONE), { total: 0, pages: [] });
});

test("a value or chart the deck does not have counts too, as the page shows it as missing", () => {
  const data = { values: { rev: { key: "rev", label: "收入", value: 420, source: null, edited: null }, lost: { key: "lost", label: "流失", value: "", source: null, edited: null } }, charts: {} };
  assert.deepEqual(slidePlaceholders("## 收入 {{v:rev}}\n\n---\n\n## 流失 {{v:lost}}，{{v:gone}}\n\n---\n\n{{chart:rev_month}}", data), { total: 3, pages: [2, 3] });
});

test("a free page's placeholders are counted in its text, not in its scripts", () => {
  assert.equal(htmlPlaceholders("<p>[[待补充：地址]]</p><script>const a = '[[TODO]]'</script>").total, 1);
});
