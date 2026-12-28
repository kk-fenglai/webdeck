// Prints a PDF the way the deployed route does: with lib/slides/pdf.ts, the serverless browser, and only the files the
// build traced for that route, in a directory of their own. A file missing from the trace fails here, not on the live site.
//
//   npm run check:pdf -w web    after a build, on Linux x64
//
// `postbuild` runs it in every Vercel build (--in-vercel-build), where it stops a deployment that could not export.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDeck, readerData } from "@webdeck/deck";
import { themeCss } from "@webdeck/deck/theme-css";
import { getDocumentProxy } from "unpdf";

if (process.argv.includes("--in-vercel-build") && !process.env.VERCEL) { console.log("· not a Vercel build, skipping the PDF check"); process.exit(0); }

const web = fileURLToPath(new URL("..", import.meta.url));
const repo = resolve(web, "../..");
const trace = join(web, ".next/server/app/api/decks/[id]/pdf/route.js.nft.json");
assert.ok(existsSync(trace), "no build to check: run `npm run build` first");

const FILE = "销售明细表.xlsx";
const value = (key, n) => [key, { key, label: key, value: n, unit: "万元", source: { kind: "cell", fileId: "f1", sheet: "S", cell: "A1" }, edited: null }];
const data = {
  values: Object.fromEntries([value("m7", 120), value("m8", 138), value("m9", 167)]),
  charts: { rev: { key: "rev", type: "bar", title: "季度收入", categories: ["七月", "八月", "九月"], series: [{ name: "收入", valueKeys: ["m7", "m8", "m9"] }] } },
};
const SLIDES = ["# 第三季度销售汇报\n\n华东区与海外市场", "## 收入走势\n\n{{chart:rev}}", "## 重点事项\n\n- 交货周期**缩短**到十二天\n- 下季度扩充售后团队"];
const deck = (names) => buildDeck(SLIDES.join("\n\n---\n\n"), { meta: { title: "检查", lang: "zh-CN", theme: "vault" }, for: "readers", data: readerData(data, names), themeCss }).html;

/** What the PDF holds: its text by page, and the characters drawn as an empty box because no font had them (glyph 0). */
async function read(pdf) {
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  const pages = [];
  let boxes = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    pages.push((await page.getTextContent()).items.map((i) => i.str ?? "").join("").normalize("NFKC"));
    const { argsArray } = await page.getOperatorList();
    for (const args of argsArray) for (const run of args ?? []) if (Array.isArray(run)) boxes += run.filter((g) => g?.originalCharCode === 0).length;
  }
  return { pages, boxes };
}

// Its font configuration names /tmp, so it cannot be given a directory of its own.
if (existsSync(join(tmpdir(), "chromium"))) console.log("· using the browser an earlier run unpacked in " + tmpdir() + ", so its archive is not checked");

const started = Date.now();
const root = mkdtempSync(join(tmpdir(), "pdf-check-"));
try {
  for (const listed of JSON.parse(readFileSync(trace, "utf8")).files) {
    const from = resolve(dirname(trace), listed);
    const to = join(root, relative(repo, from));
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  }
  const cwd = join(root, relative(repo, web));
  copyFileSync(join(web, "lib/slides/pdf.ts"), join(cwd, "pdf.mts"));
  writeFileSync(join(cwd, "print.mjs"), `import { readFileSync, writeFileSync } from "node:fs";
import { renderPdf } from "./pdf.mts";
for (const name of ["plain", "sources"]) writeFileSync(name + ".pdf", (await renderPdf(readFileSync(name + ".html", "utf8"), async () => null, AbortSignal.timeout(50_000))).pdf);
`);
  writeFileSync(join(cwd, "plain.html"), deck());
  writeFileSync(join(cwd, "sources.html"), deck({ f1: FILE }));
  // the environment of the function, without the build's secrets
  execFileSync(process.execPath, ["print.mjs"], { cwd, env: { PATH: process.env.PATH, VERCEL: "1" }, stdio: "inherit", timeout: 120_000 });

  for (const name of ["plain", "sources"]) {
    const pdf = readFileSync(join(cwd, `${name}.pdf`));
    assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
    const { pages, boxes } = await read(pdf);
    const text = pages.join("\n");
    assert.equal(pages.length, SLIDES.length, "one page per slide");
    for (const words of ["第三季度销售汇报", "季度收入", "缩短", "下季度扩充售后团队"]) assert.ok(text.includes(words), `the PDF lacks “${words}”:\n${text}`);
    assert.equal(boxes, 0, `${boxes} characters have no font`);
    assert.equal(text.includes(FILE), name === "sources", "source file names are printed only when asked for");
  }
  console.log(`✓ PDF export works with the files the build ships (${((Date.now() - started) / 1000).toFixed(1)} s)`);
} catch (e) {
  console.error(`✗ PDF export does not work with the files the build ships: ${e.message}`);
  process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
