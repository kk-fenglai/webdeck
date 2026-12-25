import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";
import { sentence } from "../i18n/errors";
import JSZip from "jszip";
import * as CFB from "cfb";
import * as XLSX from "xlsx";
import { extractContent, extractPages, fillImages, imageMarker, readablePages, UnreadableFile, MAX_IMAGES_PER_FILE } from "./text";
import { kindFromName, UPLOAD_ACCEPT } from "./formats";

const utf8 = (s: string) => new TextEncoder().encode(s);
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const utf16le = (s: string) => Uint8Array.from(s.split("").flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]));
const cat = (...parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
// "你好，世界" as Windows writes it on a Chinese system
const GBK_HELLO = [0xc4, 0xe3, 0xba, 0xc3, 0xa3, 0xac, 0xca, 0xc0, 0xbd, 0xe7];
const joined = (pages: { text: string }[]) => pages.map((p) => p.text).join("\n");
const read = async (data: Uint8Array, name: string) => joined(await extractPages(data, name));
const fails = (data: Uint8Array, name: string, message: RegExp) =>
  assert.rejects(extractContent(data, name), (e: Error) => e instanceof UnreadableFile && message.test(sentence("zh", e.said)));

async function zip(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const z = new JSZip();
  for (const [path, body] of Object.entries(files)) z.file(path, body);
  return z.generateAsync({ type: "uint8array" });
}
function ole(streams: Record<string, Uint8Array>): Uint8Array {
  const cfb = CFB.utils.cfb_new();
  for (const [name, body] of Object.entries(streams)) CFB.utils.cfb_add(cfb, `/${name}`, Buffer.from(body));
  return new Uint8Array(CFB.write(cfb, { type: "buffer" }) as Buffer);
}

test("text: UTF-8, UTF-16 with a byte-order mark and GBK all come out as the same words", async () => {
  assert.equal(await read(utf8("你好，世界"), "a.txt"), "你好，世界");
  assert.equal(await read(cat([0xef, 0xbb, 0xbf], utf8("你好，世界")), "a.txt"), "你好，世界");
  assert.equal(await read(cat([0xff, 0xfe], utf16le("你好，世界")), "a.txt"), "你好，世界");
  assert.equal(await read(Uint8Array.from(GBK_HELLO), "a.txt"), "你好，世界");
  assert.equal(await read(Uint8Array.from(GBK_HELLO), "notes.log"), "你好，世界");
});

test("csv: a GBK file gives its cells, not mojibake", async () => {
  // "月份,金额" then "九月,12.5"
  const data = cat([0xd4, 0xc2, 0xb7, 0xdd, 0x2c, 0xbd, 0xf0, 0xb6, 0xee, 0x0a, 0xbe, 0xc5, 0xd4, 0xc2, 0x2c], utf8("12.5\n"));
  const got = await extractContent(data, "sales.csv");
  assert.equal(got.kind, "csv");
  assert.equal(got.sheets?.[0].cells.A1.v, "月份");
  assert.equal(got.sheets?.[0].cells.B2.v, 12.5);
  assert.match(joined(got.pages), /A1=月份 \| B1=金额\nA2=九月 \| B2=12.5/);
});

test("an .xls that is really an HTML table, as many systems export, is read as a sheet", async () => {
  const got = await extractContent(utf8("<html><body><table><tr><td>型号</td><td>单价</td></tr><tr><td>A1</td><td>35</td></tr></table></body></html>"), "export.xls");
  assert.equal(got.kind, "xlsx");
  assert.equal(got.sheets?.[0].cells.A1.v, "型号");
  assert.equal(got.sheets?.[0].cells.B2.v, 35);
});

test("html: tags, scripts and styles are gone, the words stay", async () => {
  const html = `<!DOCTYPE html><html><head><title>页</title><style>p{color:red}</style></head><body><script>var a = "<b>";</script><h1>季度总结</h1><p>销量 &amp; 利润</p></body></html>`;
  assert.equal(await read(utf8(html), "page.html"), "季度总结\n销量 & 利润");
  assert.equal(await read(utf8(html), "wrongly-named.txt"), "季度总结\n销量 & 利润");
});

test("json, xml and yaml are kept as they are written", async () => {
  assert.equal(await read(utf8(`{"名称": "灵图"}`), "a.json"), `{"名称": "灵图"}`);
  assert.equal(await read(utf8("<订单><数量>3</数量></订单>"), "a.xml"), "<订单><数量>3</数量></订单>");
});

test("a file that is not text and not a known format fails with a message naming its extension", async () => {
  const binary = Uint8Array.from({ length: 4000 }, (_, i) => (i * 37) % 256);
  await fails(binary, "model.dwg", /不支持 \.dwg 格式/);
  await fails(cat(utf8("looks like text"), [0, 0, 0], utf8("until here")), "data.bin", /不支持 \.bin 格式/);
  await fails(binary, "noextension", /认不出这个文件的格式/);
  await fails(Uint8Array.from({ length: 5000 }, (_, i) => [0x42, 0x4d][i] ?? 7), "old.bmp", /不支持 \.bmp 格式/);
});

test("a file is read by what its bytes are, whatever it is called", async () => {
  const docx = await zip({ "word/document.xml": "<w:document><w:body><w:p><w:r><w:t>合同正文</w:t></w:r></w:p></w:body></w:document>" });
  for (const name of ["contract.docx", "contract", "contract.txt", "contract.pdf"]) {
    const got = await extractContent(docx, name);
    assert.equal(got.kind, "docx", name);
    assert.equal(joined(got.pages), "合同正文", name);
  }
  const png = Uint8Array.from({ length: 5000 }, (_, i) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a][i] ?? 7);
  assert.equal((await extractContent(png, "screenshot.txt")).kind, "image");
});

test("a zip, a Pages or Keynote file and a picture over 4 MB each fail with what to do about it", async () => {
  await fails(await zip({ "a.txt": "x" }), "files.zip", /压缩包/);
  await fails(await zip({ "Index/Document.iwa": "x" }), "letter.pages", /\.pages.*导出为 Word 或 PDF/);
  await fails(await zip({ "index.xml": "<x/>" }), "deck.key", /\.key.*导出为 PowerPoint 或 PDF/);
  await fails(await zip({ "Index/Document.iwa": "x" }), "budget.numbers", /\.numbers.*导出为 Excel 或 CSV/);
  await fails(Uint8Array.from({ length: 4 * 1024 * 1024 + 1 }, (_, i) => [0xff, 0xd8, 0xff][i] ?? 7), "photo.jpg", /超过 4MB/);
  await fails(cat([0x50, 0x4b, 0x03, 0x04], utf8("not really a zip")), "broken.docx", /打不开/);
});

test("password-protected Office files fail with a message that says so", async () => {
  // an encrypted docx, xlsx or pptx is an OLE file holding the real one
  await fails(ole({ EncryptionInfo: utf8("x"), EncryptedPackage: utf8("y") }), "secret.docx", /密码保护/);
  const encryptedDoc = new Uint8Array(0x400);
  encryptedDoc.set([...u16(0xa5ec), ...u16(0xc1)]);
  encryptedDoc.set(u16(0x0300), 0x0a);
  await fails(ole({ WordDocument: encryptedDoc, "1Table": new Uint8Array(64) }), "secret.doc", /密码保护/);
  const encryptedPpt = cat(u16(0), u16(0x0ff6), u32(0x14), u32(0x14), u32(0xf3d1c4df), u32(0));
  await fails(ole({ "PowerPoint Document": new Uint8Array(64), "Current User": encryptedPpt }), "secret.ppt", /密码保护/);
  const odt = await zip({ mimetype: "application/vnd.oasis.opendocument.text", "META-INF/manifest.xml": `<manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry>`, "content.xml": "\u0001\u0002" });
  await fails(odt, "secret.odt", /密码保护/);
});

/** A Word 97-2003 file: text in the WordDocument stream, and a piece table that says where and in which width. */
function doc(pieces: { text: string; wide: boolean }[], counts: { body: number; footnotes?: number; headers?: number; textboxes?: number }): Uint8Array {
  const TEXT_AT = 0x400;
  const bodies = pieces.map((p) => (p.wide ? utf16le(p.text) : latin1(p.text)));
  const word = new Uint8Array(TEXT_AT + bodies.reduce((n, b) => n + b.length, 0));
  const head = new DataView(word.buffer);
  head.setUint16(0, 0xa5ec, true);
  head.setUint16(2, 0xc1, true);
  head.setUint16(0x0a, 0x0200, true);
  head.setInt32(0x4c, counts.body, true);
  head.setInt32(0x50, counts.footnotes ?? 0, true);
  head.setInt32(0x54, counts.headers ?? 0, true);
  head.setInt32(0x64, counts.textboxes ?? 0, true);
  const cps = [0], pcds: number[] = [];
  let at = TEXT_AT;
  pieces.forEach((p, i) => {
    word.set(bodies[i], at);
    cps.push(cps[i] + p.text.length);
    pcds.push(...u16(0), ...u32(p.wide ? at : ((at * 2) | 0x40000000) >>> 0), ...u16(0));
    at += bodies[i].length;
  });
  const plc = [...cps.flatMap(u32), ...pcds];
  // a property block comes first in real files, and has to be stepped over
  const clx = [1, ...u16(2), 0xaa, 0xbb, 2, ...u32(plc.length), ...plc];
  const table = cat(new Uint8Array(16), clx);
  head.setUint32(0x1a2, 16, true);
  head.setUint32(0x1a6, clx.length, true);
  return ole({ WordDocument: word, "1Table": table });
}

test("doc and wps: body, footnotes and text boxes are read, headers and field codes are not", async () => {
  const body = "季度总结\rSales were \u0013 HYPERLINK \"http://x\" \u0014up 18%\u0015.\r型号\u0007单价\u0007\u0007";
  const footnote = "\u0002 数据来自财务部\r";
  const header = "机密 第 1 页\r";
  const textbox = "文本框里的话\r";
  const data = doc(
    [{ text: body.slice(0, 5), wide: true }, { text: body.slice(5, 49), wide: false }, { text: body.slice(49) + footnote + header + textbox, wide: true }],
    { body: body.length, footnotes: footnote.length, headers: header.length, textboxes: textbox.length },
  );
  const want = "季度总结\nSales were up 18%.\n型号\n单价\n\n数据来自财务部\n文本框里的话";
  for (const name of ["report.doc", "report.wps", "report"]) { // kind-audit:ok
    const got = await extractContent(data, name);
    assert.equal(got.kind, "docx", name);
    assert.equal(joined(got.pages), want, name);
  }
});

const rec = (type: number, body: Uint8Array | number[], head = 0) => cat(u16(head), u16(type), u32(body.length), body);
const container = (type: number, children: Uint8Array[], instance = 0) => rec(type, cat(...children), (instance << 4) | 0xf);
const chars = (s: string) => rec(0x0fa0, utf16le(s));
const byteText = (s: string) => rec(0x0fa8, latin1(s));

/** A PowerPoint 97-2003 file saved twice: the first save's copy of slide 1 is still in the stream, and is dead. */
function ppt(): Uint8Array {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  const put = (r: Uint8Array) => { offsets.push(parts.reduce((n, p) => n + p.length, 0)); parts.push(r); return offsets.at(-1)!; };
  const slidePersist = (ref: number) => rec(0x03f3, cat(u32(ref), u32(0), u32(0), u32(0), u32(0)));
  const textbox = (s: string) => container(0xf00d, [chars(s)]);
  const stale = put(container(0x03ee, [textbox("第一次保存的旧文字")]));
  const document = put(container(0x03e8, [
    container(0x0ff0, [byteText("Master title")], 1),
    container(0x0ff0, [slidePersist(2), chars("产品介绍\r第一行"), slidePersist(3), byteText("Price list")], 0),
  ]));
  const slide2 = put(container(0x03ee, [container(0xf002, [textbox("单价 35 元")])]));
  const firstDir = put(rec(0x1772, cat(u32((3 << 20) | 1), u32(document), u32(stale), u32(slide2))));
  const firstEdit = put(rec(0x0ff5, cat(u32(0), u32(0), u32(0), u32(firstDir), u32(1), u32(4), u32(0))));
  const slide1 = put(container(0x03ee, [container(0xf002, [textbox("文本框：全新上市")])]));
  const lastDir = put(rec(0x1772, cat(u32((1 << 20) | 2), u32(slide1))));
  const lastEdit = put(rec(0x0ff5, cat(u32(0), u32(0), u32(firstEdit), u32(lastDir), u32(1), u32(4), u32(0))));
  return ole({ "PowerPoint Document": cat(...parts), "Current User": cat(u16(0), u16(0x0ff6), u32(0x14), u32(0x14), u32(0xe391c05f), u32(lastEdit)) });
}

test("ppt and dps: one page per slide, in slide order, from the live copy of each slide", async () => {
  for (const name of ["deck.ppt", "deck.dps", "deck.bin"]) {
    const got = await extractContent(ppt(), name);
    assert.equal(got.kind, "pptx", name);
    assert.deepEqual(got.pages, [{ page: 1, text: "产品介绍\n第一行\n文本框：全新上市" }, { page: 2, text: "Price list\n单价 35 元" }], name);
  }
});

test("ppt: a file whose directory is unusable still gives its text", async () => {
  const stream = cat(container(0x03ee, [chars("只有这一页")]), container(0x03e8, [container(0x0ff0, [byteText("Loose text")])]));
  assert.equal(await read(ole({ "PowerPoint Document": stream }), "odd.ppt"), "只有这一页\nLoose text");
});

test("xls and et: a binary workbook is a sheet whatever its extension", async () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["型号", "单价"], ["A1", 35]]), "报价");
  const xls = new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "biff8" }) as Buffer);
  const ods = new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "ods" }) as Buffer);
  for (const [data, name] of [[xls, "price.xls"], [xls, "price.et"], [xls, "price"], [ods, "price.ods"]] as const) {
    const got = await extractContent(data, name);
    assert.equal(got.kind, "xlsx", name);
    assert.equal(joined(got.pages), "[报价]\nA1=型号 | B1=单价\nA2=A1 | B2=35", name);
  }
});

test("ods: a workbook that leaves its styles out is read like one that has them", async () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["型号", "单价"], ["A1", 35]]), "报价");
  const whole = new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "ods" }) as Buffer);
  const without = (await JSZip.loadAsync(whole)).remove("styles.xml");
  assert.deepEqual(await extractContent(await without.generateAsync({ type: "uint8array" }), "price.ods"), await extractContent(whole, "price.ods"));
});

const uni = (c: string) => `\\u${c.charCodeAt(0)}`;

test("rtf: unicode escapes, GBK bytes and plain text are read, and fonts, pictures and field codes are not", async () => {
  const rtf = String.raw`{\rtf1\ansi\ansicpg936\deff0{\fonttbl{\f0\fnil\fcharset134 \'cb\'ce\'cc\'e5;}}{\colortbl ;\red0\green0\blue0;}{\*\generator Riched20 10.0}{\info{\title secret title}}
\pard\f0\fs24 \'c4\'e3\'ba\'c3\'a3\'ac\'ca\'c0\'bd\'e7\par
Sales ${uni("同")}?${uni("比")}?\uc2 ${uni("上")}\'c9\'cf\uc1  18%\line{\field{\*\fldinst HYPERLINK "http://x"}{\fldrslt link text}}\par
{\pict\pngblip 89504e470d0a1a0a}a \{brace\} and a back\\slash\par}`;
  const got = await extractContent(latin1(rtf), "notes.rtf");
  assert.equal(got.kind, "docx");
  assert.equal(joined(got.pages), "你好，世界\nSales 同比上 18%\nlink text\na {brace} and a back\\slash");
  assert.equal(await read(cat(latin1(String.raw`{\rtf1\ansi\ansicpg936 `), GBK_HELLO, latin1("}")), "raw-bytes.doc"), "你好，世界");
  // the header says Western, the font says Chinese: the font is right
  const byFont = String.raw`{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\fswiss\fcharset0 Arial;}{\f1\fnil\fprq2\fcharset134 SimSun;}}\f0 caf\'e9 {\f1 \'c4\'e3\'ba\'c3} na\'efve}`;
  assert.equal(await read(latin1(byFont), "mixed.rtf"), "café 你好 naïve");
});

const ODF_PARA = (t: string) => `<text:p text:style-name="P1">${t}</text:p>`;

test("odt: paragraphs, table cells and pictures are read, tracked deletions are not", async () => {
  const shot = Uint8Array.from({ length: 5000 }, (_, i) => [0x89, 0x50, 0x4e, 0x47][i] ?? 7);
  const content = `<office:document-content><office:automatic-styles><style:style style:name="P1"/></office:automatic-styles><office:body><office:text>
    <text:tracked-changes><text:changed-region><text:deletion>${ODF_PARA("删掉的话")}</text:deletion></text:changed-region></text:tracked-changes>
    <text:h text:outline-level="1">操作手册</text:h>
    ${ODF_PARA(`第一步<text:s/>点&quot;设置&quot;<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body>${ODF_PARA("在右上角")}</text:note-body></text:note><text:line-break/>然后保存`)}
    ${ODF_PARA(`<draw:frame><draw:image xlink:href="Pictures/a.png" xlink:type="simple"/></draw:frame>`)}
    <table:table><table:table-row><table:table-cell>${ODF_PARA("型号")}</table:table-cell><table:table-cell>${ODF_PARA("单价")}</table:table-cell></table:table-row></table:table>
  </office:text></office:body></office:document-content>`;
  const data = await zip({ mimetype: "application/vnd.oasis.opendocument.text", "content.xml": content, "Pictures/a.png": shot });
  const got = await extractContent(data, "manual.odt");
  assert.equal(got.kind, "docx");
  assert.deepEqual(got.images, [{ id: 1, mime: "image/png", data: shot }]);
  assert.equal(joined(fillImages(got.pages, new Map([[1, "设置窗口"]]))), `操作手册\n第一步 点"设置" [注：在右上角]\n然后保存\n[图片：设置窗口]\n型号\n单价`);
});

test("odp: one page per slide, without the speaker notes", async () => {
  const slide = (t: string) => `<draw:page draw:name="p"><draw:frame><draw:text-box>${ODF_PARA(t)}</draw:text-box></draw:frame><presentation:notes><draw:frame><draw:text-box>${ODF_PARA("备注")}</draw:text-box></draw:frame></presentation:notes></draw:page>`;
  const data = await zip({ mimetype: "application/vnd.oasis.opendocument.presentation", "content.xml": `<office:document-content><office:body><office:presentation>${slide("封面")}${slide("第二页")}</office:presentation></office:body></office:document-content>` });
  const got = await extractContent(data, "deck.odp");
  assert.equal(got.kind, "pptx");
  assert.deepEqual(got.pages, [{ page: 1, text: "封面" }, { page: 2, text: "第二页" }]);
});

test("epub: chapters come in the order the book lists them", async () => {
  const chapter = (t: string) => `<html><head><title>x</title><style>p{}</style></head><body><h1>${t}</h1><p>正文 ${t}</p></body></html>`;
  const data = await zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<container><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "OEBPS/book.opf": `<package><manifest><item id="b" href="text/second.xhtml"/><item id="a" href="text/first.xhtml"/><item id="css" href="s.css"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>`,
    "OEBPS/text/first.xhtml": chapter("第一章"),
    "OEBPS/text/second.xhtml": chapter("第二章"),
  });
  const got = await extractContent(data, "book.epub");
  assert.equal(got.kind, "text");
  assert.equal(joined(got.pages), "第一章\n正文 第一章\n\n第二章\n正文 第二章");
});

/** A PDF written by hand: Helvetica text, and one 2×2 grey image that pages may draw at any size. */
function pdf(pages: string[], imageFilter = ""): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 ${imageFilter} /Length 4 >>\nstream\n\x20\x60\xa0\xe0\nendstream`,
    ...pages.flatMap((content, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> /XObject << /Im 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ]),
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return latin1(out);
}
const words = (s: string) => `BT /F1 14 Tf 40 700 Td (${s}) Tj ET`;
const image = (w: number, h: number) => `q ${w} 0 0 ${h} 0 0 cm /Im Do Q`;

test("pdf: a scanned page is rendered for transcription, a page with a picture keeps its text and gets the picture described", async () => {
  const data = pdf([
    words("Quarterly report, text only on this page."),
    image(600, 800),
    `${words("Figure 1 shows the sales by region.")} ${image(300, 300)}`,
    `${words("A page with a small logo in the corner.")} ${image(40, 40)}`,
    "",
  ]);
  const got = await extractContent(data, "report.pdf");
  assert.equal(got.kind, "pdf");
  assert.deepEqual(got.images.map((i) => [i.id, i.mime, i.pdfPage]), [[1, "image/png", { number: 2, scanned: true }], [2, "image/png", { number: 3, scanned: false }]]);
  assert.deepEqual([...got.images[0].data.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.deepEqual(got.unreadPages, []);

  const read = readablePages(got, new Map([[1, "合同\n\n甲方：灵图\n乙方：星河"], [2, "柱状图：华东 120，华南 80"]]));
  assert.deepEqual(read, [
    { page: 1, text: "Quarterly report, text only on this page." },
    { page: 2, text: "合同\n\n甲方：灵图\n乙方：星河" },
    { page: 3, text: "Figure 1 shows the sales by region.\n[图片：柱状图：华东 120，华南 80]" },
    { page: 4, text: "A page with a small logo in the corner." },
  ]);
});

test("pdf: scanned pages that were not read are named, so the text is not taken for the whole file", async () => {
  const scans = MAX_IMAGES_PER_FILE + 3;
  const got = await extractContent(pdf([words("Cover page of a long scanned contract."), ...Array.from({ length: scans }, () => image(600, 800))]), "scan.pdf");
  assert.equal(got.images.length, MAX_IMAGES_PER_FILE);
  assert.deepEqual(got.unreadPages, [22, 23, 24]);
  // the model answered for every page but the fifth
  const answers = new Map(got.images.filter((i) => i.pdfPage?.number !== 5).map((i) => [i.id, `第 ${i.pdfPage?.number} 页的字`]));
  const read = readablePages(got, answers);
  assert.equal(read.length, 1 + (MAX_IMAGES_PER_FILE - 1) + 1);
  assert.deepEqual(read.at(-1), { page: 5, text: "（第 5、22–24 页是扫描页或空白页，没有读出来）" });
});

test("pdf: a scan in a compression that cannot be decoded is reported unread, not passed over as a blank page", async () => {
  const got = await extractContent(pdf([words("Cover page of a black-and-white scan."), image(600, 800)], "/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 2 /Rows 2 >>"), "fax.pdf");
  assert.deepEqual(got.images, []);
  assert.deepEqual(got.unreadPages, [2]);
  assert.match(joined(readablePages(got, new Map())), /第 2 页是扫描页或空白页，没有读出来/);
});

test("pdf: a page with no text whose words are drawn as outlines is rendered for transcription", async () => {
  const strokes = Array.from({ length: 60 }, (_, i) => `${40 + i * 8} 400 m ${44 + i * 8} 420 l S`).join(" ");
  const got = await extractContent(pdf([strokes, "0 0 m 10 10 l S"]), "outlined.pdf");
  assert.deepEqual(got.images.map((i) => i.pdfPage), [{ number: 1, scanned: true }]);
});

test("a file that gives no text at all is a failure, not an empty success", async () => {
  const scanOnly = await extractContent(pdf([image(600, 800)]), "scan.pdf");
  assert.throws(() => readablePages(scanOnly, new Map()), (e: Error) => e instanceof UnreadableFile && e.message === "file.onlyPictures");
  const empty = await extractContent(await zip({ "word/document.xml": "<w:document><w:body></w:body></w:document>" }), "empty.docx");
  assert.throws(() => readablePages(empty, new Map()), (e: Error) => e instanceof UnreadableFile && e.message === "file.noText");
});

test("pdf: reading a damaged file prints nothing from it, and still gives its words", async () => {
  const damaged = pdf([`/MARK-colour cs BT /MARK-font 14 Tf 40 700 Td (Words of a damaged page.) Tj ET ${image(600, 400)}`], "/Filter /MARK-filter");
  const printed: string[] = [];
  const spies = (["error", "warn", "log", "info", "debug"] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { printed.push(format(...a)); }));
  const got = await extractContent(damaged, "damaged.pdf").finally(() => spies.forEach((s) => s.mock.restore()));
  assert.deepEqual(got.pages, [{ page: 1, text: "Words of a damaged page.\n" + imageMarker(1) }]);
  assert.deepEqual(got.images.map((i) => [i.id, i.mime, i.pdfPage]), [[1, "image/png", { number: 1, scanned: false }]]);
  assert.deepEqual(printed, []);
});

test("pdf: a password-protected file fails with a message that says so", async () => {
  const locked = latin1(new TextDecoder("latin1").decode(pdf([words("secret")])).replace("/Root 1 0 R", "/Root 1 0 R /Encrypt << /Filter /Standard /V 1 /R 2 /O (" + "o".repeat(32) + ") /U (" + "u".repeat(32) + ") /P -44 >> /ID [(0123456789abcdef) (0123456789abcdef)]"));
  await fails(locked, "locked.pdf", /密码保护/);
});

test("every picker offers the formats the extractor reads, and names map onto the kinds the lists know", () => {
  const offered = UPLOAD_ACCEPT.split(",");
  for (const ext of [".doc", ".ppt", ".wps", ".dps", ".et", ".xls", ".odt", ".odp", ".ods", ".rtf", ".epub", ".numbers", ".txt", ".md", ".markdown", ".html", ".htm", ".json", ".xml", ".yaml", ".yml", ".tsv", ".log", ".csv", ".pdf", ".docx", ".pptx", ".xlsx", ".png", ".jpg", ".jpeg", ".webp", ".gif"]) {
    assert.ok(offered.includes(ext), ext);
  }
  assert.deepEqual(["a.DOC", "a.wps", "a.rtf", "a.ppt", "a.dps", "a.et", "a.ods", "a.tsv", "a.epub", "a.unknown", "noext"].map((n) => kindFromName(n)), ["docx", "docx", "docx", "pptx", "pptx", "xlsx", "xlsx", "csv", "text", "text", "text"]);
  assert.equal(kindFromName("scan", "application/pdf"), "pdf");
  assert.equal(kindFromName("photo", "image/heic"), "image");
});
