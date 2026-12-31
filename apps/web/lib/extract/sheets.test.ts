import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { readSheets, sheetsToPrompt } from "./sheets";
import { UnreadableFile } from "./sniff";

function book(fill: (ws: XLSX.WorkSheet) => void, name = "数据"): Uint8Array {
  const ws: XLSX.WorkSheet = { "!ref": "A1:C5" };
  fill(ws);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, name);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx", cellDates: true }));
}

test("keeps raw value and formatted text for percent cells", () => {
  const [s] = readSheets(book((ws) => { ws.B2 = { t: "n", v: 0.18, z: "0%" }; }));
  assert.deepEqual(s.cells.B2, { v: 0.18, w: "18%", t: "n" });
});

test("formula cell keeps computed result", () => {
  const [s] = readSheets(book((ws) => {
    ws.A1 = { t: "n", v: 2 };
    ws.A2 = { t: "n", v: 3 };
    ws.A3 = { t: "n", f: "A1+A2", v: 5 };
  }));
  assert.equal(s.cells.A3.v, 5);
  assert.equal(s.cells.A3.t, "n");
});

test("dates are kept as their formatted text", () => {
  const [s] = readSheets(book((ws) => { ws.A1 = { t: "d", v: new Date(Date.UTC(2026, 8, 1)), z: "yyyy-mm-dd" }; }));
  assert.equal(s.cells.A1.t, "d");
  assert.equal(s.cells.A1.v, "2026-09-01");
  assert.equal(s.cells.A1.w, "2026-09-01");
});

test("refuses sheets past maxCells instead of truncating", () => {
  const data = book((ws) => { for (const a of ["A1", "B1", "C1", "A2"]) ws[a] = { t: "n", v: 1 }; });
  assert.throws(() => readSheets(data, 3), (e: unknown) => e instanceof UnreadableFile && e.said.code === "file.tooManyCells");
  assert.equal(readSheets(data)[0].truncated, false);
});

test("drops empty cells, reads csv", () => {
  const [s] = readSheets(book((ws) => { ws.A2 = { t: "s", v: "  " }; ws.A3 = { t: "s", v: "ok" }; }));
  assert.deepEqual(Object.keys(s.cells), ["A3"]);
  const [c] = readSheets("月,额\n9月,1234.5\n");
  assert.equal(c.cells.B2.v, 1234.5);
});

test("an error value is kept as the text the sheet shows, in a workbook and in a csv", () => {
  const [s] = readSheets(book((ws) => { ws.A1 = { t: "e", v: 42 }; ws.B1 = { t: "e", v: 7, f: "1/0" }; ws.C1 = { t: "n", v: 5 }; }));
  const [c] = readSheets("#N/A,#DIV/0!,5\n");
  for (const { cells } of [s, c]) {
    assert.deepEqual([cells.A1, cells.B1], [{ v: "#N/A", w: "#N/A", t: "s" }, { v: "#DIV/0!", w: "#DIV/0!", t: "s" }]);
    assert.equal(cells.C1.v, 5);
  }
});

test("sheetsToPrompt writes one line per row", () => {
  const [s] = readSheets(book((ws) => {
    ws.A5 = { t: "s", v: "9月" }; ws.B5 = { t: "n", v: 1234.5 }; ws.C5 = { t: "n", v: 0.18, z: "0%" };
  }));
  assert.equal(sheetsToPrompt([s]), "[数据]\nA5=9月 | B5=1234.5 | C5=18%");
});
