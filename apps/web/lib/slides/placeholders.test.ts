import test from "node:test";
import assert from "node:assert/strict";
import { htmlPlaceholders, slidePlaceholders } from "./placeholders";

test("placeholders are counted with the pages they are on, speaker notes left out", () => {
  const md = [
    "<!-- .class: cover -->\n# 报价\n\n[[待补充：联系人]] · [[To confirm: phone]]",
    "## 价格\n\n- 单价 180\n\n???\n[[待补充：底价]]",
    "## 交期\n\n- [[TODO]]",
  ].join("\n\n---\n\n");
  assert.deepEqual(slidePlaceholders(md), { total: 3, pages: [1, 3] });
  assert.deepEqual(slidePlaceholders("# 好了\n\n[官网](https://a.b)"), { total: 0, pages: [] });
});

test("a free page's placeholders are counted in its text, not in its scripts", () => {
  assert.equal(htmlPlaceholders("<p>[[待补充：地址]]</p><script>const a = '[[TODO]]'</script>").total, 1);
});
