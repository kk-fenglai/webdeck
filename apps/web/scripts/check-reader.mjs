// Reads a spreadsheet and a Word file with the reading program as the build ships it: for each way a file comes in, the
// copy that was traced for that route, in a directory of its own. A route without it could read no upload.
//
//   npm run check:reader -w web    after a build; `postbuild` runs it
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { READER, readApart } from "../lib/extract/apart.ts";

const web = fileURLToPath(new URL("..", import.meta.url));
const server = join(web, ".next/server/app");
const ROUTES = ["api/slides/[id]/files/route", "api/mcp/files/route", "api/mcp/route", "(admin)/knowledge/page"];

const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["型号", "单价"], ["A1", 35.5]]), "报价");
const xlsx = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
const zip = new JSZip();
zip.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>第三季度销售汇报</w:t></w:r></w:p></w:body></w:document>");
const docx = await zip.generateAsync({ type: "uint8array" });

const root = mkdtempSync(join(tmpdir(), "reader-check-"));
try {
  for (const [i, route] of ROUTES.entries()) {
    const trace = join(server, `${route}.js.nft.json`);
    assert.ok(existsSync(trace), `no build of ${route} to check: run \`npm run build\` first`);
    const shipped = JSON.parse(readFileSync(trace, "utf8")).files.map((f) => resolve(dirname(trace), f)).find((f) => f === join(web, READER));
    assert.ok(shipped, `${route} is shipped without ${READER}`);
    const reader = join(root, String(i), READER);
    mkdirSync(dirname(reader), { recursive: true });
    cpSync(shipped, reader);
    const sheet = await readApart(xlsx, "a.xlsx", { reader });
    assert.equal(sheet.sheets?.[0].cells.B2.v, 35.5);
    assert.deepEqual((await readApart(docx, "a.docx", { reader })).pages, [{ page: 1, text: "第三季度销售汇报" }]);
  }
  console.log(`✓ the ${ROUTES.length} ways a file comes in can read it with what the build ships`);
} catch (e) {
  console.error(`✗ ${e.message}`);
  process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
