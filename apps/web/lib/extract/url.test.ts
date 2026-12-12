import test from "node:test";
import assert from "node:assert/strict";
import { downloadName } from "./url";

test("a downloaded file is named as the server names it, else after the last part of its address", () => {
  assert.equal(downloadName("https://example.com/files/report%202026.pdf?dl=1", null), "report 2026.pdf");
  assert.equal(downloadName("https://example.com/download?id=7", 'attachment; filename="q3-sales.xlsx"'), "q3-sales.xlsx");
  assert.equal(downloadName("https://example.com/d", "attachment; filename*=UTF-8''%E4%B8%89%E5%AD%A3%E5%BA%A6.docx"), "三季度.docx");
  assert.equal(downloadName("https://example.com/", null), "download");
});
test("a name cannot carry a path", () => {
  assert.equal(downloadName("https://example.com/x", 'attachment; filename="../../etc/passwd"'), ".._.._etc_passwd");
});
