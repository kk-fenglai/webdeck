import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { extractContent, extractPages, fillImages, imageDescription, MAX_IMAGES_PER_FILE } from "./text";

async function zipOf(path: string, xml: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(path, xml);
  return zip.generateAsync({ type: "uint8array" });
}

const text = async (kind: "docx" | "pptx", path: string, xml: string) =>
  (await extractPages(kind, await zipOf(path, xml), `file.${kind}`)).map((p) => p.text).join("\n");

test("docx: a table gives its cell text, not its markup", async () => {
  const got = await text("docx", "word/document.xml", `<w:document><w:body>
    <w:p><w:r><w:t>名称自主申报承诺书</w:t></w:r></w:p>
    <w:tbl><w:tblPr><w:tblStyle w:val="5"/><w:tblW w:w="0" w:type="auto"/></w:tblPr>
      <w:tblGrid><w:gridCol w:w="2130"/></w:tblGrid>
      <w:tr><w:trPr><w:trHeight w:val="600"/></w:trPr>
        <w:tc><w:tcPr><w:tcW w:w="2130" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>申报名称</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t xml:space="preserve">灵图互联网 </w:t></w:r><w:r><w:tab/><w:t>工作室</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body></w:document>`);
  assert.doesNotMatch(got, /[<>]|w:/);
  assert.equal(got, "名称自主申报承诺书\n申报名称\n灵图互联网 工作室");
});

test("pptx: a table gives its cell text, not its markup", async () => {
  const got = await text("pptx", "ppt/slides/slide1.xml", `<p:sld><p:cSld><p:spTree>
    <p:sp><p:txBody><a:p><a:r><a:t>季度汇报</a:t></a:r></a:p></p:txBody></p:sp>
    <p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tblPr firstRow="1"/><a:tblGrid><a:gridCol w="100"/></a:tblGrid>
      <a:tr h="370"><a:tc><a:txBody><a:p><a:r><a:t>销量</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc></a:tr>
    </a:tbl></a:graphicData></a:graphic></p:graphicFrame>
  </p:spTree></p:cSld></p:sld>`);
  assert.doesNotMatch(got, /[<>]|a:/);
  assert.equal(got, "季度汇报\n销量");
});

const PRIVATE_USE = /[-]/;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const bytes = (magic: number[], size: number, fill = 7) => Uint8Array.from({ length: size }, (_, i) => magic[i] ?? fill);
const png = (size = 5000, fill = 7) => bytes(PNG, size, fill);

async function zipFiles(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [path, body] of Object.entries(files)) zip.file(path, body);
  return zip.generateAsync({ type: "uint8array" });
}
const rels = (targets: Record<string, string>) =>
  `<Relationships>${Object.entries(targets).map(([id, t]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${t}"/>`).join("")}</Relationships>`;
const para = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
const drawing = (rid: string) => `<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${rid}" cstate="print"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
const docx = (body: string, targets: Record<string, string>, media: Record<string, Uint8Array>) =>
  zipFiles({ "word/document.xml": `<w:document><w:body>${body}</w:body></w:document>`, "word/_rels/document.xml.rels": rels(targets), ...media });
const joined = (pages: { text: string }[]) => pages.map((p) => p.text).join("\n");

test("docx: a picture's description lands between the paragraphs around it", async () => {
  const shot = png();
  const data = await docx(para("第一步") + drawing("rId4") + para("第三步"), { rId4: "media/image1.png" }, { "word/media/image1.png": shot });
  const { pages, images } = await extractContent("docx", data, "a.docx");
  assert.equal(images.length, 1);
  assert.equal(images[0].mime, "image/png");
  assert.deepEqual(images[0].data, shot);
  assert.equal(joined(fillImages(pages, new Map([[images[0].id, "红圈标出\n“下一步”按钮"]]))), "第一步\n[图片：红圈标出 “下一步”按钮]\n第三步");
});

test("docx: an icon-sized picture or an unsupported format is left out", async () => {
  const data = await docx(
    para("第一步") + drawing("rId1") + drawing("rId2") + para("第三步"),
    { rId1: "media/bullet.png", rId2: "media/chart.emf" },
    { "word/media/bullet.png": png(500), "word/media/chart.emf": bytes([1, 0, 0, 0], 5000) },
  );
  const { pages, images } = await extractContent("docx", data, "a.docx");
  assert.deepEqual(images, []);
  assert.equal(joined(pages), "第一步\n第三步");
});

test("docx: a picture with no description leaves no trace in the text", async () => {
  const data = await docx(
    para("第一步") + drawing("rId1") + para("第二步") + drawing("rId2") + para("第三步"),
    { rId1: "media/a.png", rId2: "media/b.png" },
    { "word/media/a.png": png(5000, 1), "word/media/b.png": png(5000, 2) },
  );
  const { pages, images } = await extractContent("docx", data, "a.docx");
  assert.deepEqual(images.map((i) => i.id), [1, 2]);
  assert.match(joined(pages), PRIVATE_USE);
  assert.equal(joined(fillImages(pages, new Map([[2, "确认对话框"]]))), "第一步\n第二步\n[图片：确认对话框]\n第三步");
  assert.equal(joined(fillImages(pages, new Map())), "第一步\n第二步\n第三步");
  assert.equal(joined(await extractPages("docx", data, "a.docx")), "第一步\n第二步\n第三步");
});

test("docx: a picture used twice is one image, and only the first 20 pictures are kept", async () => {
  const twice = await docx(para("甲") + drawing("rId1") + para("乙") + drawing("rId1"), { rId1: "media/a.png" }, { "word/media/a.png": png() });
  const got = await extractContent("docx", twice, "a.docx");
  assert.equal(got.images.length, 1);
  assert.equal(joined(fillImages(got.pages, new Map([[1, "图"]]))), "甲\n[图片：图]\n乙");

  const n = MAX_IMAGES_PER_FILE + 2;
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  const many = await docx(
    ids.map((i) => drawing(`rId${i}`)).join(""),
    Object.fromEntries(ids.map((i) => [`rId${i}`, `media/i${i}.png`])),
    Object.fromEntries(ids.map((i) => [`word/media/i${i}.png`, png(5000, i)])),
  );
  const kept = await extractContent("docx", many, "a.docx");
  assert.equal(kept.images.length, MAX_IMAGES_PER_FILE);
  assert.deepEqual(kept.images[MAX_IMAGES_PER_FILE - 1].data, png(5000, MAX_IMAGES_PER_FILE));
  const filled = fillImages(kept.pages, new Map(kept.images.map((i) => [i.id, `图${i.id}`])));
  assert.equal(joined(filled).split("\n").length, MAX_IMAGES_PER_FILE);
  assert.doesNotMatch(joined(filled), PRIVATE_USE);
});

test("pptx: a slide's picture lands on that slide", async () => {
  const slide = (t: string, pic = "") => `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp>${pic}</p:spTree></p:cSld></p:sld>`;
  const shot = bytes([0xff, 0xd8, 0xff, 0xe0], 6000);
  const data = await zipFiles({
    "ppt/slides/slide1.xml": slide("封面"),
    "ppt/slides/slide2.xml": slide("操作步骤", `<p:pic><p:blipFill><a:blip r:embed="rId2"><a:extLst/></a:blip></p:blipFill></p:pic>`),
    "ppt/slides/_rels/slide2.xml.rels": rels({ rId1: "../slideLayouts/slideLayout1.xml", rId2: "../media/image1.jpeg" }),
    "ppt/media/image1.jpeg": shot,
  });
  const { pages, images } = await extractContent("pptx", data, "a.pptx");
  assert.deepEqual(images, [{ id: 1, mime: "image/jpeg", data: shot }]);
  assert.deepEqual(fillImages(pages, new Map([[1, "设置窗口"]])), [{ page: 1, text: "封面" }, { page: 2, text: "操作步骤\n[图片：设置窗口]" }]);
});

test("image file: one page that is its description, and no page without one", async () => {
  const shot = png();
  const { pages, images } = await extractContent("image", shot, "shot.png");
  assert.deepEqual(images, [{ id: 1, mime: "image/png", data: shot }]);
  assert.deepEqual(fillImages(pages, new Map([[1, "登录页"]])), [{ page: 1, text: "[图片：登录页]" }]);
  assert.deepEqual(fillImages(pages, new Map()), []);
  assert.deepEqual(await extractContent("image", bytes([0x42, 0x4d], 5000), "old.bmp"), { pages: [], sheets: null, images: [] });
});

test("a vision reply that describes nothing gives no description", () => {
  assert.equal(imageDescription(" 窗口标题是“另存为”。 \n"), "窗口标题是“另存为”。");
  for (const reply of ["", "  ", "SKIP", "skip.", "I see [Unsupported Image] and cannot describe it."]) assert.equal(imageDescription(reply), null);
});
