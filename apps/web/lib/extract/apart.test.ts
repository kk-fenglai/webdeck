import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { format } from "node:util";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { buildReader } from "../../scripts/build-reader.mjs";
import { sentence } from "../i18n/errors";
import { readApart } from "./apart";
import { doc, ppt } from "./office97";
import { READ_LIMITS } from "./read-limits";
import { extractContent, fillImages, UnreadableFile, type DocImage } from "./text";

// Limits here are far below the real ones, so that no test needs much memory or time.
const dir = mkdtempSync(join(tmpdir(), "read-apart-"));
const reader = join(dir, "reader.cjs");
buildReader(reader);
after(() => rmSync(dir, { recursive: true, force: true }));

const TOO_MUCH = "文件内容太多，读不了。请删掉不用的工作表或图片，或分成几份再上传";
const TOO_SLOW = "文件读得太久，已停下。请分成几份再上传；表格也可以另存为 CSV";
const BUSY = "现在读文件的人多，请过几分钟再上传";
const UNOPENED = "文件打不开，可能已损坏，或者内容和扩展名不符";
const NOT_STARTED = "Allpage 这边出了问题，这份文件没有读成。文件没有坏，请过几分钟再上传；如果一直这样，请联系网站管理员";

const utf8 = (s: string) => new TextEncoder().encode(s);
const TEXT = utf8("你好");
const zipOf = (files: Record<string, string | Uint8Array>) => {
  const z = new JSZip();
  for (const [path, body] of Object.entries(files)) z.file(path, body);
  return z.generateAsync({ type: "uint8array", compression: "DEFLATE" });
};
const docx = (text: string, more: Record<string, string> = {}) => zipOf({ "word/document.xml": `<w:document><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`, ...more });
const workbook = (rows: unknown[][], bookType: XLSX.BookType = "xlsx") => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "明细");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType }));
};

let programs = 0;
/** A reading program that does something else. `say(value)` writes one frame; `ready`: it starts by saying that it is ready. */
function program(body: string, ready = true): string {
  const path = join(dir, `other-${++programs}.cjs`);
  writeFileSync(path, `const say = (value) => { const b = Buffer.from(JSON.stringify(value)), h = Buffer.alloc(5); h.writeUInt32LE(b.length, 0); process.stdout.write(Buffer.concat([h, b])); };
${ready ? "say({ ready: true });" : ""}
process.stdin.resume(); process.stdin.on("end", async () => { ${body} });`);
  return path;
}
const children = () => readFileSync(`/proc/${process.pid}/task/${process.pid}/children`, "utf8").trim().split(/\s+/).filter(Boolean);
const lines = () => mock.method(console, "error", () => {});
const printed = (m: ReturnType<typeof lines>) => m.mock.calls.map((c) => format(...c.arguments));

/** What the person reads, and what the log gets. The process has to be gone by then. */
async function refused(data: Uint8Array, name: string, options: Parameters<typeof readApart>[2]) {
  const log = lines();
  try {
    let said = "";
    await assert.rejects(readApart(data, name, options), (e) => { assert.ok(e instanceof UnreadableFile); said = sentence("zh", e.said); return true; });
    assert.deepEqual(children().filter((pid) => cmdline(pid).includes(options?.reader ?? "?")), [], "the reading process has ended");
    return { said, log: printed(log) };
  } finally {
    log.mock.restore();
  }
}
const cmdline = (pid: string) => { try { return readFileSync(`/proc/${pid}/cmdline`, "utf8"); } catch { return ""; } };

test("the reading process sees two settings and none of the site's, opens no other file, writes nothing and starts nothing", async () => {
  const secrets = ["DATABASE_URL", "AUTH_SECRET", "RESEND_API_KEY", "OPENAI_API_KEY", "S3_SECRET_ACCESS_KEY", "NODE_OPTIONS_OF_THE_SITE"];
  const before = Object.fromEntries(secrets.map((k) => [k, process.env[k]]));
  for (const k of secrets) process.env[k] = "made-up";
  const other = join(dir, "other.txt");
  writeFileSync(other, "x");
  try {
    const got = await readApart(TEXT, "a.txt", { reader: program(`
      const fs = require("fs"), tries = {
        parent: () => fs.readFileSync("/proc/" + process.ppid + "/environ"), own: () => fs.readFileSync("/proc/self/environ"), other: () => fs.readFileSync(${JSON.stringify(other)}),
        write: () => fs.writeFileSync(${JSON.stringify(join(dir, "made.txt"))}, "x"), start: () => { const r = require("child_process").spawnSync("true"); if (r.error) throw r.error; }, thread: () => new (require("worker_threads").Worker)("0", { eval: true }),
      };
      const done = Object.entries(tries).filter(([, f]) => { try { f(); return true; } catch { return false; } }).map(([name]) => name);
      say({ kind: "text", sheets: false }); say({ page: { page: 1, text: JSON.stringify({ names: Object.keys(process.env), done }) } }); say({ done: true });`) });
    const { names, done } = JSON.parse(got.pages[0].text);
    assert.deepEqual(names.filter((n: string) => !["PATH", "TZ"].includes(n)), []);
    assert.deepEqual(done, []);
  } finally {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test("the reading program has no way to the network in it", () => {
  const code = readFileSync(reader, "utf8");
  assert.match(code, /require\("(node:)?stream"\)/, "the form in which it would show");
  assert.doesNotMatch(code, /(?:require|import)\(["'](?:node:)?(?:https?|http2|net|tls|dns|dgram|undici)(?:\/\w+)?["']\)/);
});

test("a file over the time limit is stopped and says so, and other requests are answered while it is read", async () => {
  const server = createServer((_, res) => res.end("ok")).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const stuck = refused(TEXT, "a.txt", { reader: program("for (;;);"), limits: { ...READ_LIMITS, readMs: 1500 } });
    let slowest = 0;
    for (let i = 0; i < 10; i++) {
      const t = performance.now();
      assert.equal(await (await fetch(url)).text(), "ok");
      slowest = Math.max(slowest, performance.now() - t);
      if (i === 5) assert.ok(children().some((pid) => cmdline(pid).includes("other-")), "the process is there while it reads");
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(slowest < 1000, `an answer took ${slowest} ms`);
    assert.equal((await stuck).said, TOO_SLOW);
  } finally {
    server.close();
  }
});

test("a file over the memory limit is stopped: outside the heap by the site, inside it by Node", async () => {
  const limits = { ...READ_LIMITS, memoryMb: 300, marginMb: 100 };
  // slow and bounded, so that without the limit this test only fails
  const outside = await refused(TEXT, "a.txt", { limits, reader: program("const all = []; for (let i = 0; i < 40; i++) { all.push(Buffer.alloc(10 * 1024 * 1024, 1)); await new Promise((r) => setTimeout(r, 40)); }") });
  assert.equal(outside.said, TOO_MUCH);
  assert.match(outside.log.join("\n"), /"code":"memory"/);
  const inside = await refused(TEXT, "a.txt", { limits: { ...limits, memoryMb: 1300, heapMb: 40 }, reader: program("const all = []; for (let i = 0; i < 3e6; i++) all.push({ i });") });
  assert.equal(inside.said, TOO_MUCH);
});

test("a file over the memory limit is not taken for a program that did not start when the site is busy until then", async () => {
  const path = program("");
  // before it waits for the file, so that it needs nothing from the site, which is busy
  writeFileSync(path, `${readFileSync(path, "utf8")}\nconst all = Buffer.alloc(300 * 1024 * 1024, 1); setInterval(() => all.length, 1000);`);
  const memory = () => { for (const pid of children()) if (cmdline(pid).includes(path)) return Number(/^VmRSS:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) / 1024; return 0; };
  const got = refused(TEXT, "a.txt", { reader: path, limits: { ...READ_LIMITS, memoryMb: 300, marginMb: 100 } });
  const until = Date.now() + 15_000;
  let used = 0;
  while ((used = memory()) < 250 && Date.now() < until);
  assert.ok(used >= 250, "it is over the limit before the site looks for the first time");
  const { said, log } = await got;
  assert.equal(said, TOO_MUCH);
  assert.match(log.join("\n"), /"code":"memory"/);
});

test("a zip file that is too much once unpacked, or has too many parts, is refused before it is read", async () => {
  const limits = { ...READ_LIMITS, openedBytes: 1024 * 1024, parts: 20 };
  const big = await docx("第一段", { "word/media/filler.bin": "0".repeat(2 * 1024 * 1024) });
  assert.ok(big.length < 20_000, "the limit is about the unpacked size");
  const opened = await refused(big, "a.docx", { reader, limits });
  assert.equal(opened.said, TOO_MUCH);
  assert.match(opened.log.join("\n"), /"code":"opened"/);
  const many = await docx("第一段", Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`word/part${i}.xml`, "x"])));
  const parts = await refused(many, "a.docx", { reader, limits });
  assert.equal(parts.said, TOO_MUCH);
  assert.match(parts.log.join("\n"), /"code":"parts"/);
  assert.equal((await readApart(big, "a.docx", { reader })).pages[0].text, "第一段", "within the limits it is read");
});

test("an answer longer than the site takes is refused as too much", async () => {
  assert.equal((await refused(utf8("字".repeat(20_000)), "a.txt", { reader, limits: { ...READ_LIMITS, answerBytes: 10_000 } })).said, TOO_MUCH);
});

test("five files at once are all read, one after the other", async () => {
  let most = 0;
  const watch = setInterval(() => { most = Math.max(most, children().filter((pid) => cmdline(pid).includes("reader.cjs")).length); }, 5);
  const got = await Promise.all(Array.from({ length: 5 }, async (_, i) => readApart(await docx(`第${i}份`), "a.docx", { reader }))).finally(() => clearInterval(watch));
  assert.deepEqual(got.map((c) => c.pages[0].text), ["第0份", "第1份", "第2份", "第3份", "第4份"]);
  assert.equal(most, 1);
});

test("whoever waits too long for a turn is told so, and the line goes on without them", async () => {
  const slow = refused(TEXT, "slow.txt", { reader: program("for (;;);"), limits: { ...READ_LIMITS, readMs: 1500 } });
  await new Promise((r) => setTimeout(r, 100));
  await assert.rejects(readApart(TEXT, "a.txt", { reader, limits: { ...READ_LIMITS, waitMs: 200 } }), (e) => e instanceof UnreadableFile && sentence("zh", e.said) === BUSY);
  const next = readApart(TEXT, "a.txt", { reader });
  assert.equal((await slow).said, TOO_SLOW);
  assert.equal((await next).pages[0].text, "你好");
});

test("a process that ends early or answers with something that does not fit reads nothing, and the site does not read the file itself", async () => {
  const start = 'say({ kind: "xlsx", sheets: true }); ', end = " say({ done: true });";
  const wrong: Record<string, string> = {
    "ends once it is ready": program(""),
    "says twice that it is ready": program("say({ ready: true });"),
    "stops half way": program(start),
    "fails after its answer": program(`${start}${end} process.exitCode = 3;`),
    "not a frame": program('process.stdout.write("hello, this is not a frame");'),
    "an unknown kind": program(`say({ kind: "pdf", sheets: false });${end}`),
    "an unknown reason": program('say({ refused: "ai.busy" });'),
    "text that is none": program(`${start}say({ page: { page: 1, text: 5 } });${end}`),
    "more than a page has": program(`${start}say({ page: { page: 1, text: "a", html: "b" } });${end}`),
    "a cell nowhere": program(`${start}say({ sheet: { name: "S", range: "A1", truncated: false } }); say({ cells: [["__proto__", { v: 1, t: "n" }]] });${end}`),
    "a number in words": program(`${start}say({ sheet: { name: "S", range: "A1", truncated: false } }); say({ cells: [["A1", { v: "1", t: "n" }]] });${end}`),
    "too many cells": program(`${start}say({ sheet: { name: "S", range: "A1", truncated: false } }); for (let i = 0; i < 51; i++) say({ cells: Array.from({ length: 1000 }, (_, k) => ["A" + (i * 1000 + k + 1), { v: 1, t: "n" }]) });${end}`),
    "a picture that is none": program(`${start}const h = Buffer.alloc(5); h.writeUInt32LE(4000, 0); h[4] = 1; process.stdout.write(Buffer.concat([h, Buffer.alloc(4000, 7)]));${end}`),
  };
  for (const [what, path] of Object.entries(wrong)) {
    const { said, log } = await refused(TEXT, "a.txt", { reader: path });
    assert.equal(said, UNOPENED, what);
    assert.match(log.join("\n"), /"code":"broken"/, what);
  }
});

test("a reading program that never says it is ready did not start: the file is not blamed, and the next one is read", async () => {
  const node = process.execPath;
  const strict = join(dir, "strict-node");
  writeFileSync(strict, `#!/bin/sh\nexec "${node}" --a-switch-it-does-not-know "$@"\n`);
  chmodSync(strict, 0o755);
  const answer = 'say({ kind: "text", sheets: false }); say({ page: { page: 1, text: "a" } }); say({ done: true });';
  const ways: Record<string, { exec?: string; path?: string; readMs?: number }> = {
    "no such program": { exec: join(dir, "no-node") },
    "a switch it does not know": { exec: strict },
    "the reading program is not there": { path: join(dir, "missing.cjs") },
    "it ends at once": { path: program("", false) },
    "it is killed at once": { path: program('process.kill(process.pid, "SIGKILL");', false) },
    "it says nothing until the time is over": { path: program("for (;;);", false), readMs: 1000 },
    "it answers without having said so": { path: program(answer, false) },
    "it says something else first": { path: program('process.stdout.write("hello, this is not a frame");', false) },
  };
  for (const [what, { exec = node, path = reader, readMs = READ_LIMITS.readMs }] of Object.entries(ways)) {
    process.execPath = exec;
    try {
      const { said, log } = await refused(TEXT, "a.txt", { reader: path, limits: { ...READ_LIMITS, readMs } });
      assert.equal(said, NOT_STARTED, what);
      assert.equal(log.length, 1, what);
      assert.match(log[0], /"code":"unstarted"/, what);
    } finally {
      process.execPath = node;
    }
  }
  assert.equal((await readApart(TEXT, "a.txt", { reader })).pages[0].text, "你好");
});

/** Stands in for Node's spawn while `run` runs. */
async function withSpawn<T>(spawn: () => unknown, run: () => Promise<T>): Promise<T> {
  const real = mock.method(childProcess, "spawn", spawn as never);
  syncBuiltinESMExports();
  try { return await run(); } finally { real.mock.restore(); syncBuiltinESMExports(); }
}
const timers = () => process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;

for (const [what, spawn] of Object.entries({
  // what Node does with ENOMEM
  "Node throws": () => { throw Object.assign(new Error("spawn ENOMEM"), { code: "ENOMEM" }); },
  // and with EMFILE: a child without a pid and without pipes, and the error a moment later
  "Node gives a child without pipes": () => {
    const child = Object.assign(new EventEmitter(), { pid: undefined, stdin: undefined, stdout: undefined, kill: () => false });
    process.nextTick(() => child.emit("error", Object.assign(new Error("spawn EMFILE"), { code: "EMFILE" })));
    return child;
  },
})) test(`no process could be made, and ${what}: said and logged as not started, nothing goes on running, and the next file is read`, async () => {
  const before = timers();
  const { said, log } = await withSpawn(spawn, () => refused(TEXT, "a.txt", { reader }));
  assert.equal(said, NOT_STARTED);
  assert.equal(log.length, 1);
  assert.match(log[0], /"code":"unstarted"/);
  assert.equal(timers(), before);
  assert.equal((await readApart(TEXT, "a.txt", { reader })).pages[0].text, "你好");
});

test("the log has the format, the size and the reason of a file that was given up, and neither its name nor its words", async () => {
  const over = { reader, limits: { ...READ_LIMITS, openedBytes: 1000 } };
  const { log } = await refused(await docx("机密内容".repeat(500)), "特别的名字-Quillon.docx", over);
  assert.equal(log.length, 1);
  assert.match(log[0], /"format":"docx","bytes":\d+,.*"code":"opened"/);
  assert.doesNotMatch(log[0], /特别|Quillon|机密/);
  assert.match((await refused(await docx("机密内容".repeat(500)), "a.Quillon", over)).log[0], /"format":"other"/);
});

test("a reason of the file itself comes through, and is not logged as given up", async () => {
  const same = async (data: Uint8Array, name: string) => {
    const own = await extractContent(data, name).then(() => null, (e: UnreadableFile) => e.said);
    const { log } = await refused(data, name, { reader });
    assert.deepEqual(log, []);
    await assert.rejects(readApart(data, name, { reader }), (e) => { assert.deepEqual((e as UnreadableFile).said, own); return true; });
    return sentence("zh", own!);
  };
  assert.match(await same(await zipOf({ "a.txt": "x" }), "a.zip"), /不支持压缩包/);
  assert.match(await same(await zipOf({ "a.txt": "x" }), "a.rar"), /不支持 \.rar/);
  assert.match(await same(await zipOf({ "a.txt": "x" }), "奇怪"), /认不出/);
  assert.match(await same(await zipOf({ "Index/Document.iwa": "x" }), "a.pages"), /\.pages/);
});

test("a spreadsheet past the cell limit keeps its refusal with the limit when read apart", async () => {
  const overCells = utf8(Array.from({ length: 5001 }, () => "1,2,3,4,5,6,7,8,9,10").join("\n"));
  const own = await extractContent(overCells, "big.csv").then(() => null, (e: UnreadableFile) => e.said);
  assert.deepEqual(own, { code: "file.tooManyCells", params: { max: 50_000 } });
  const log = lines();
  try {
    await assert.rejects(readApart(overCells, "big.csv", { reader }), (e) => {
      assert.ok(e instanceof UnreadableFile);
      assert.deepEqual(e.said, own);
      assert.equal(sentence("zh", e.said), "表格超过 50000 个单元格，放不下，请拆分后再上传");
      assert.equal(sentence("en", e.said), "the spreadsheet has over 50000 cells and does not fit. Split it and upload again");
      return true;
    });
    assert.deepEqual(printed(log), []);
  } finally {
    log.mock.restore();
  }
});

test("a zip file is read apart whatever stands near its start, and pictures and PDFs are not", async () => {
  const z = new JSZip();
  z.file("%PDF-1.7", "x", { compression: "STORE" });
  z.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>里面是 Word</w:t></w:r></w:p></w:body></w:document>");
  const both = await z.generateAsync({ type: "uint8array" });
  assert.equal((await readApart(both, "a.pdf", { reader })).pages[0].text, "里面是 Word");
  const missing = { reader: join(dir, "missing.cjs") };
  assert.equal((await refused(both, "a.pdf", missing)).said, NOT_STARTED);
  const png = Uint8Array.from({ length: 5000 }, (_, i) => [0x89, 0x50, 0x4e, 0x47][i] ?? 7);
  assert.deepEqual((await readApart(png, "a.png", missing)).images[0].data, png);
});

/** A picture by a hash of its bytes: a difference between two pictures would be thousands of lines long. */
const marked = ({ data, ...image }: DocImage) => ({ ...image, sha: createHash("sha256").update(data).digest("hex") });

test("every format reads the same apart as in the site's own process, cell by cell and word by word", async () => {
  const picture = Uint8Array.from({ length: 5000 }, (_, i) => [0x89, 0x50, 0x4e, 0x47][i] ?? 7);
  const second = Uint8Array.from({ length: 6000 }, (_, i) => [0xff, 0xd8, 0xff][i] ?? 9);
  const words = "季度总结\r单价 35 元\r";
  const rows = [["日期", "型号", "数量", "单价", "金额", "有货"], ...Array.from({ length: 500 }, (_, i) => [new Date(Date.UTC(2026, i % 12, 1 + (i % 28))), `A-${i}`, i, i / 3, -i * 1.005, i % 2 === 0])];
  const page = "<p>第一章</p><p>正文 &amp; 符号 \u{1F600}</p>";
  const files: [string, Uint8Array | Promise<Uint8Array>][] = [
    ["a.xlsx", workbook(rows)], ["a.xls", workbook(rows, "biff8")], ["a.xlsb", workbook(rows, "xlsb")], ["a.ods", workbook(rows, "ods")],
    ["a.csv", utf8(rows.map((r) => r.join(",")).join("\n"))], ["a.tsv", utf8("型号\t单价\nA1\t35")], ["export.xls", utf8("<table><tr><td>型号</td></tr><tr><td>35</td></tr></table>")],
    ["empty.xlsx", workbook([])],
    ["a.docx", zipOf({ "word/document.xml": `<w:document><w:body>${"<w:p><w:r><w:t>一段文字，\u2028 有些长。</w:t></w:r></w:p>".repeat(3000)}<w:p><a:blip r:embed="r1"/></w:p></w:body></w:document>`, "word/_rels/document.xml.rels": '<Relationship Id="r1" Target="media/a.png"/>', "word/media/a.png": picture })],
    // the picture listed last comes first in the text
    ["two.docx", zipOf({ "word/document.xml": '<w:p><w:t>前</w:t></w:p><w:p><a:blip r:embed="r2"/></w:p><w:p><w:t>中</w:t></w:p><w:p><a:blip r:embed="r1"/></w:p><w:p><w:t>后</w:t></w:p>', "word/_rels/document.xml.rels": '<Relationship Id="r1" Target="media/a.png"/><Relationship Id="r2" Target="media/b.jpeg"/>', "word/media/a.png": picture, "word/media/b.jpeg": second })],
    ["a.doc", doc([{ text: words, wide: true }], { body: words.length })], ["a.ppt", ppt()],
    ["a.pptx", zipOf({ "ppt/slides/slide1.xml": "<a:p><a:t>第一页</a:t></a:p>", "ppt/slides/slide10.xml": "<a:p><a:t>第十页</a:t></a:p>", "ppt/slides/slide2.xml": '<a:p><a:t>第二页</a:t></a:p><a:blip r:embed="r1"/>', "ppt/slides/_rels/slide2.xml.rels": '<Relationship Id="r1" Target="../media/a.png"/>', "ppt/media/a.png": picture })],
    ["a.odt", zipOf({ mimetype: "application/vnd.oasis.opendocument.text", "content.xml": '<office:body><text:p>一段</text:p><draw:image xlink:href="Pictures/a.png"/></office:body>', "Pictures/a.png": picture })],
    ["a.odp", zipOf({ mimetype: "application/vnd.oasis.opendocument.presentation", "content.xml": "<office:body><draw:page><text:p>一页</text:p></draw:page></office:body>" })],
    ["a.epub", zipOf({ mimetype: "application/epub+zip", "META-INF/container.xml": '<rootfile full-path="c.opf"/>', "c.opf": '<item id="a" href="a.xhtml"/><itemref idref="a"/>', "a.xhtml": page })],
    ["a.rtf", utf8("{\\rtf1\\ansi\\ansicpg936 A \\u20320?\\par B}")], ["a.html", utf8(`<html><body>${page}</body></html>`)],
    ["a.txt", utf8("一段文字。\n\n".repeat(5000))], ["a.md", utf8("# 标题\n\n\u{1F600} 正文")],
  ];
  for (const [name, data] of files) {
    const { pages, sheets, ...rest } = await readApart(await data, name, { reader });
    const own = await extractContent(await data, name);
    // as they are stored, which is as JSON
    assert.equal(JSON.stringify([pages, sheets]), JSON.stringify([own.pages, own.sheets]), name);
    assert.deepStrictEqual({ ...rest, images: rest.images.map(marked) }, { kind: own.kind, images: own.images.map(marked), unreadPages: own.unreadPages }, name);
    assert.ok(pages.length || name === "empty.xlsx", `${name} has something to compare`);
    if (name !== "two.docx") continue;
    const seen = new Map(rest.images.map((image) => [image.id, image.mime]));
    assert.equal(fillImages(pages, seen)[0].text, "前\n[图片：image/jpeg]\n中\n[图片：image/png]\n后");
    assert.deepEqual(rest.images.map((image) => image.data.length), [second.length, picture.length]);
  }
});
