import test from "node:test";
import assert from "node:assert/strict";
import { makeT } from "../i18n/core";
import { sheetName, sourcePlace } from "./source-place";

const both = (src: Parameters<typeof sourcePlace>[1]) => [sourcePlace(makeT("zh"), src), sourcePlace(makeT("en"), src)];

test("a spreadsheet's place is its sheet, by name when known", () => {
  assert.deepEqual(both({ file: "报价.xlsx", page: 2, sheet: "出口报价" }), ["工作表「出口报价」", "sheet “出口报价”"]);
  assert.deepEqual(both({ file: "报价.XLS", page: 2 }), ["第 2 个工作表", "sheet 2"]);
});

test("a CSV is one table, so its name is enough", () => {
  assert.deepEqual(both({ file: "报价.csv", page: 1 }), [null, null]);
  assert.deepEqual(both({ file: "报价.csv", sheet: "Sheet1" }), [null, null]);
});

test("other files keep their pages, and the stored kind wins over the name", () => {
  assert.deepEqual(both({ file: "目录.pdf", page: 3 }), ["第 3 页", "page 3"]);
  assert.deepEqual(both({ file: "新品.csv 介绍", kind: "url", page: 1 }), ["第 1 页", "page 1"]);
  assert.deepEqual(both({ file: "报价", kind: "xlsx", page: 1 }), ["第 1 个工作表", "sheet 1"]);
  assert.deepEqual(both({ file: "目录.pdf" }), [null, null]);
});

test("only a workbook's sheets have names", () => {
  const pages = [{ page: 2, text: "", label: "Sheet1" }];
  assert.equal(sheetName({ kind: "xlsx", pages }, 2), "Sheet1");
  assert.equal(sheetName({ kind: "xlsx", pages }, 1), undefined);
  assert.equal(sheetName({ kind: "csv", pages }, 2), undefined);
  assert.equal(sheetName(undefined, 2), undefined);
});
