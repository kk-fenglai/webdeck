// Reads a spreadsheet and a Word file with the reading program as the build made it, and finds by itself the ways a file
// comes in: every page and route whose built code names the program. Each must be shipped with it (next.config.ts), or it
// could read no upload.
//
//   npm run check:reader -w web    after a build; `postbuild` runs it
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { READER, readApart } from "../lib/extract/apart.ts";

const web = fileURLToPath(new URL("..", import.meta.url));
const server = join(web, ".next/server");
const TRACE = ".js.nft.json";

/** What the build ships with each page and route: its name and its files. */
function traces() {
  assert.ok(existsSync(server), "no build to check: run `npm run build` first");
  return readdirSync(server, { recursive: true }).filter((f) => f.endsWith(TRACE)).sort().map((f) => {
    const trace = join(server, f), own = trace.slice(0, -".nft.json".length);
    return { route: f.slice(0, -TRACE.length), files: [own, ...JSON.parse(readFileSync(trace, "utf8")).files.map((x) => resolve(dirname(trace), x))] };
  });
}
/** Whether a built file names the program. Many routes share a file. */
const named = new Map();
const names = (f) => {
  if (!named.has(f)) named.set(f, f.startsWith(server) && f.endsWith(".js") && readFileSync(f, "utf8").includes(READER));
  return named.get(f);
};

const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["型号", "单价"], ["A1", 35.5]]), "报价");
const xlsx = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
const zip = new JSZip();
zip.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>第三季度销售汇报</w:t></w:r></w:p></w:body></w:document>");
const docx = await zip.generateAsync({ type: "uint8array" });

const root = mkdtempSync(join(tmpdir(), "reader-check-"));
try {
  const ways = traces().filter(({ files }) => files.some(names));
  assert.ok(ways.length, `no page or route names ${READER}: either none reads uploads any more, or this check no longer sees which do`);
  const program = join(web, READER);
  const without = ways.filter(({ files }) => !files.includes(program)).map(({ route }) => route);
  assert.ok(!without.length, `shipped without ${READER}: ${without.join(", ")}`);
  // alone in a directory, as nothing else is sure to be there where it runs
  const reader = join(root, "reader.cjs");
  cpSync(program, reader);
  const sheet = await readApart(xlsx, "a.xlsx", { reader });
  assert.equal(sheet.sheets?.[0].cells.B2.v, 35.5);
  assert.deepEqual((await readApart(docx, "a.docx", { reader })).pages, [{ page: 1, text: "第三季度销售汇报" }]);
  console.log(`✓ a file can be read with what the build ships, in each of the ${ways.length} ways it comes in: ${ways.map(({ route }) => route).join(", ")}`);
} catch (e) {
  console.error(`✗ ${e.message}`);
  process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
