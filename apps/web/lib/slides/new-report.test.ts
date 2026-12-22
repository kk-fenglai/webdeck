import test from "node:test";
import assert from "node:assert/strict";
import { reportDefaults } from "./new-report";

test("a report created from the English interface is an English report", () => {
  assert.deepEqual(reportDefaults("en", "Sales", "2026-Q4"), { lang: "en", title: "Sales 2026-Q4 report" });
});
test("a report created from the Chinese interface is a Chinese report", () => {
  assert.deepEqual(reportDefaults("zh", "销售部", "2026-Q4"), { lang: "zh-CN", title: "销售部 2026-Q4 汇报" });
});
test("the department keeps its own name whatever the interface language", () => {
  assert.equal(reportDefaults("en", "销售部", "2026-12").title, "销售部 2026-12 report");
});
