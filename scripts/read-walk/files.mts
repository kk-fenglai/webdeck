import JSZip from "jszip";
import * as XLSX from "xlsx";
export const TOKEN = "wd_made-up-for-this-walk-and-nothing-else-0123456";
export const WORDS = "第三季度销售汇报";
export const xlsx = () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["型号", "数量"], ["A1", 1234]]), "明细");
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
};
/** A table of numbers that takes a while to read. */
export const big = () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["a", "b"], ...Array.from({ length: 30_000 }, (_, r) => Array.from({ length: 12 }, (_, c) => 1000 + r * 12.5 + c))]), "big");
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }));
};
export const docx = (parts = 0) => {
  const z = new JSZip();
  z.file("word/document.xml", `<w:document><w:body><w:p><w:r><w:t>${WORDS}</w:t></w:r></w:p></w:body></w:document>`);
  for (let i = 0; i < parts; i++) z.file(`word/part${i}.xml`, "x");
  return z.generateAsync({ type: "nodebuffer" });
};
