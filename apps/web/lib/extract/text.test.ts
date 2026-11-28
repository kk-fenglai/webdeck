import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { extractPages } from "./text";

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
