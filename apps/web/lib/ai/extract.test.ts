import "../connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { extractContent } from "../extract/text";
import * as XLSX from "xlsx";
import { DICT } from "../i18n/dict";
import { cardsFromTables, noCardsReason } from "./extract";

const cards = async (csv: string) => cardsFromTables((await extractContent(new TextEncoder().encode(csv), "报价单.csv")).pages);

test("an uploaded price list gives one card per row, each value from its own column", async () => {
  const got = await cards("报价单 2026\n型号,品名,价格,MOQ,交期,认证,功率\nK-200,封边机,USD 1180 FOB Ningbo,,40 天,\"CE, ISO 9001\",3 kW\nK-300,重型封边机,USD 2360 FOB Ningbo,5 台,55 天,CE,5 kW\n");
  assert.deepEqual(got.map((c) => c.model), ["K-200", "K-300"]);
  const [k200, k300] = got;
  assert.equal(k200.name, "封边机");
  assert.equal(k200.priceRange?.value, "USD 1180 FOB Ningbo");
  assert.equal(k200.moq, null);
  assert.equal(k200.leadTime?.value, "40 天");
  assert.deepEqual(k200.certs?.value, ["CE", "ISO 9001"]);
  assert.deepEqual(k200.specs.map((s) => [s.key, s.value]), [["功率", "3 kW"]]);
  assert.equal(k300.moq?.value, "5 台");
});

test("a line break inside a cell neither ends the row nor starts a card", async () => {
  const got = await cards('Model,Name,"Price\n(USD)",MOQ\nK-200,"Edge\nbander",1180,10 sets\n');
  assert.deepEqual(got.map((c) => [c.model, c.name, c.moq?.value]), [["K-200", "Edge bander", "10 sets"]]);
  assert.match(got[0].priceRange!.value, /^1180/);
});

test("a bare price keeps its header only when the header gives a currency, a trade term or a unit", async () => {
  const price = async (header: string, cell = "86.5") => (await cards(`型号,"${header}"\nK-200,"${cell}"\n`))[0].priceRange?.value;
  for (const header of ["价格", "单价", "报价价格", "Price", "Unit Price", "单价/Price", "Price / 单价", "单元价格", "Country price", "价格（参考）"]) {
    assert.equal(await price(header), "86.5", header);
  }
  for (const header of ["单价 (USD)", "FOB 单价", "Price (EUR/pc)", "单价（元）", "价格/台", "price_usd", "PriceUSD", "单价 US$", "Price per set", "每台价格", "Price (pcs)", "单价（件）", "含税单价", "Price CFR Hamburg", "Price THB", "人民币单价"]) {
    assert.equal(await price(header), `86.5 (${header})`, header);
  }
  for (const cell of ["USD 1180 FOB Ningbo", "$86.50", "¥86", "￥86", "£86", "86.5元"]) assert.equal(await price("单价 (USD)", cell), cell);
  assert.equal(await price("单价 (USD)", "86.5/台"), "86.5/台 (单价 (USD))");
});

const workbook = async (sheets: Record<string, unknown[][]>) => {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return extractContent(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })), "报价单.xlsx");
};

test("a file without cards says why", async () => {
  const csv = (text: string) => extractContent(new TextEncoder().encode(text), "报价单.csv");
  const noHeader = /没有找到产品表头/, noModels = /型号那一列下面是空的/;
  assert.match(noCardsReason(await csv("品名,价格\n封边机,1180\n")), noHeader);
  assert.match(noCardsReason(await csv("型号\nK-200\n")), noHeader);
  assert.match(noCardsReason(await csv("型号,价格\n")), noModels);
  assert.match(noCardsReason(await csv("型号,价格\n,1180\n")), noModels);
  assert.match(noCardsReason(await workbook({ 说明: [["报价说明"]], 空表: [], 报价: [["货号", "价格"]] })), noModels);
  assert.match(noCardsReason(await csv("型号,价格\nK-200,1180\n")), /重新抽取/);
  assert.match(noCardsReason({ kind: "image", pages: [{ page: 1, text: "一台机器" }] }), /图片不会/);
  assert.match(noCardsReason({ kind: "pdf", pages: [{ page: 1, text: "公司简介" }] }), /AI 没有/);
});

test("every reason for no cards has English", async () => {
  const table = async (rows: unknown[][]) => noCardsReason(await workbook({ 表: rows }));
  const reasons = [noCardsReason({ kind: "image", pages: [] }), noCardsReason({ kind: "pdf", pages: [] }), await table([["品名", "价格"]]), await table([["型号", "价格"]]), await table([["型号", "价格"], ["K", 1]])];
  assert.equal(new Set(reasons).size, 5);
  for (const r of reasons) assert.ok(DICT[r], r);
});

test("cards remember which sheet they came from, counting the empty ones", async () => {
  const { pages } = await workbook({ 空表: [], 说明: [["报价说明"]], 出口报价: [["型号", "价格"], ["K-200", 1180]] });
  const page = cardsFromTables(pages)[0].priceRange?.source.page;
  assert.equal(pages.find((p) => p.page === page)?.label, "出口报价");
});

test("a table without a model column gives no cards", async () => {
  assert.deepEqual(await cards("品名,价格\n封边机,1180\n"), []);
});

const table = async (rows: string[][]) => cardsFromTables((await workbook({ 报价: rows })).pages);
const specs = (c: { specs: { key: string; value: string }[] }) => Object.fromEntries(c.specs.map((s) => [s.key, s.value]));

test("the usual ways to head a model column all give cards", async () => {
  for (const header of [
    "型号", "型 号", "型号规格", "型号/规格", "型号（mm）", "产品型号", "产品 型号", "商品型号", "货品型号", "机器型号", "设备型号", "规格型号", "规格/型号", "规格及型号", "我司型号", "工厂型号", "产品型号 Product Model",
    "货号", "产品货号", "商品货号", "款号", "编号", "产品编号", "产品编码",
    "Model", "Model No.", "MODEL NUMBER", "Models", "Model Name", "Model/型号", "Product Model", "PRODUCT MODEL NO.", "product_model", "Product Model (mm)", "Item Model", "Our Model", "Our Model No.", "Factory Model", "Machine Model", "Specification Model",
    "SKU", "Item No.", "Item", "Part No.", "P/N", "Code", "Product No.", "Product Number", "Product Code", "Product SKU", "Article No.", "Art. No.", "Style No.", "Our Item No.",
  ]) {
    const [card] = await table([[header, "Price"], ["K-200", "1180"]]);
    assert.deepEqual([card?.model, card?.name, card?.specs, card?.priceRange?.value], ["K-200", "K-200", [], "1180"], header);
  }
});

const OTHERS = ["适用型号", "配套型号", "兼容型号", "对应型号", "参考型号", "电机型号", "客户型号", "客户货号", "型号数量", "型号 数量", "型号年份", "产品适用型号", "产品型号数量", "型号（适用）",
  "Compatible Model", "Suitable for model", "For Model", "Motor Model", "Reference Model", "Customer Model", "Customer Item No.", "Model Qty", "Model Quantity", "Model No. Qty", "Model Year", "Product Model Qty", "Product Compatible Model", "Model Compatibility"];

test("a column about other models or about counts is never the model, and stays in the specs", async () => {
  for (const header of OTHERS) {
    assert.deepEqual(await table([[header, "价格"], ["X-9", "1180"]]), [], header);
    for (const own of ["型号", "产品型号", "Product Model", "货号"]) {
      for (const flip of [false, true]) {
        const pair = (a: string, b: string) => (flip ? [b, a] : [a, b]);
        const [card] = await table([[...pair(header, own), "价格"], [...pair("X-9", "K-200"), "1180"]]);
        assert.deepEqual([card.model, card.name, specs(card)], ["K-200", "K-200", { [header]: "X-9" }], `${header} + ${own}, ${flip}`);
      }
    }
  }
});

test("with several identifying columns the model wins over the item number, whatever their order", async () => {
  for (const [best, other] of [
    ["型号", "货号"], ["Model", "SKU"], ["Model", "Item No."], ["型号", "编号"], ["产品型号", "货号"], ["Product Model", "Part No."], ["Product Model", "Item No."], ["型号", "产品编号"], ["Model", "Product Code"],
    ["型号", "规格型号"], ["货号", "规格型号"], ["Part No.", "Machine Model"], ["货号", "机器型号"], ["Model No.", "Item Size"], ["货号", "Item"],
    ["Item No.", "Model Description"], ["Model", "Model Photo"], ["型号", "型号图片"], ["Model", "Model Remarks"], ["型号", "型号备注"], ["产品型号", "型号图片"], ["货号", "型号图片"], ["型号", "型号（图片）"],
  ]) {
    for (const header of [[best, other], [other, best]]) {
      const [card] = await table([[...header, "价格"], [...header.map((h) => (h === best ? "K-200" : "8801")), "1180"]]);
      assert.deepEqual([card.model, card.name, specs(card)], ["K-200", "K-200", { [other]: "8801" }], header.join());
    }
  }
  for (const header of [["货号", "SKU"], ["货号", "Part No."], ["Part No.", "货号"], ["Part No.", "Model"], ["Model", "Part No."]]) assert.equal((await table([header, ["A-1", "B-1"]]))[0].model, "A-1", header.join());
});

test("a column that counts the rows is not the item number when there is another", async () => {
  assert.deepEqual((await table([["编号", "货号"], ["1", "K-200"], ["2", "K-300"], ["备注", ""]])).map((c) => c.model), ["K-200", "K-300"]);
  assert.deepEqual((await table([["Item No.", "Product Code"], ["01", "K-200"], ["02", "K-300"]])).map((c) => c.model), ["K-200", "K-300"]);
  assert.deepEqual((await table([["编号", "品名"], ["1", "封边机"], ["2", "锯"]])).map((c) => [c.model, c.name]), [["1", "封边机"], ["2", "锯"]]);
});

test("no product is lost when item numbers tell apart what the model does not", async () => {
  const got = await table([["货号", "型号", "颜色"], ["8801", "K-200", "红"], ["8802", "K-200", "蓝"], ["8803", "", "绿"], ["8801", "K-200", "红"], ["以上价格含税", "", ""]]);
  assert.deepEqual(got.map((c) => [c.model, specs(c)["颜色"]]), [["K-200", "红"], ["K-200", "蓝"], ["8803", "绿"]]);
  assert.equal((await table([["Model", "Part No."], ["Hilux", "90915"], ["Hilux", "90916"]])).length, 2);
  assert.equal((await table([["型号", "颜色"], ["K-200", "红"], ["k-200", "蓝"]])).length, 1);
});

test("the product name is never taken from a model or item number column", async () => {
  const [card] = await table([["产品型号", "产品编号", "产品名称", "价格"], ["K-200", "8801", "封边机", "1180"]]);
  assert.deepEqual([card.model, card.name, specs(card)], ["K-200", "封边机", { 产品编号: "8801" }]);
  const [english] = await table([["Product Model", "Product", "Price"], ["K-200", "Edge bander", "1180"]]);
  assert.deepEqual([english.model, english.name], ["K-200", "Edge bander"]);
  const [both] = await table([["货号", "产品名称及型号"], ["8801", "封边机 K-200"]]);
  assert.equal(both.name, "封边机 K-200");
});

test("a title or a note above the table is not its header", async () => {
  for (const line of [
    ["产品型号表", "2026"], ["产品型号一览表", "2026"], ["Product Model List", "2026"], ["型号说明：以下价格含税", "2026"], ["产品型号请见下表", "有效期 30 天"], ["产品型号：K 系列", "2026"], ["Model: K-200", "Date: 2026-12-01"],
    ["Product Model K-200", "2026"], ["Product models are listed below", "Valid 30 days"], ["适用型号", "K 系列"], ["型号数量", "12"],
  ]) {
    const got = await table([line, ["产品型号", "品名", "价格"], ["K-200", "封边机", "1180"]]);
    assert.deepEqual(got.map((c) => [c.model, c.name, c.priceRange?.value]), [["K-200", "封边机", "1180"]], line.join());
  }
});

test("a sheet that lists one product downwards is not read as a table", async () => {
  assert.deepEqual(await table([["产品型号", "K-200"], ["功率", "3 kW"], ["价格", "1180"]]), []);
});

test("the reason for no cards names only headers that work", async () => {
  const zh = noCardsReason(await workbook({ 表: [["品名", "价格"]] }));
  const named = (text: string, quoted: RegExp) => [...text.matchAll(quoted)].map((m) => m[1]);
  const [works, fails] = [named(zh.split("旁边")[0], /「(.+?)」/g), named(zh.split("旁边")[1], /「(.+?)」/g)];
  assert.ok(works.length > 2 && fails.length);
  for (const h of works) assert.equal((await table([[h, "价格"], ["K-200", "1"]])).length, 1, h);
  for (const h of [...fails, "Compatible Model"]) assert.equal((await table([[h, "价格"], ["K-200", "1"]])).length, 0, h);
});

test("a header that only starts like the model gives way to a real one, and serves alone", async () => {
  for (const [loose, own, field] of [["Model Series", "Model", "category"], ["型号系列", "型号", "category"], ["Model Type", "SKU", "category"]] as const) {
    for (const header of [[loose, own], [own, loose]]) {
      const [card] = await table([header, header.map((h) => (h === own ? "K-200" : "K"))]);
      assert.deepEqual([card.model, card[field]], ["K-200", "K"], header.join());
    }
  }
  for (const loose of ["Model Series", "型号图片", "Model / Size", "Model Description", "型号及尺寸"]) {
    assert.equal((await table([[loose, "Price"], ["K-200", "1180"]]))[0]?.model, "K-200", loose);
  }
});

test("an item column that is not the model is the product name when no other column is", async () => {
  const name = async (header: string[], row: string[]) => { const [c] = await table([header, row]); return [c.model, c.name, specs(c)]; };
  assert.deepEqual(await name(["Item", "Item No.", "Price"], ["Chair", "C-1", "20"]), ["C-1", "Chair", {}]);
  assert.deepEqual(await name(["Item Name", "SKU", "Price"], ["Chair", "C-1", "20"]), ["C-1", "Chair", {}]);
  assert.deepEqual(await name(["Model", "Item Description", "Price"], ["C-1", "Chair", "20"]), ["C-1", "Chair", {}]);
  assert.deepEqual(await name(["Item", "Item Name", "SKU"], ["Seating", "Chair", "C-1"]), ["C-1", "Chair", { Item: "Seating" }]);
  assert.deepEqual(await name(["Item", "Name", "SKU"], ["Seating", "Chair", "C-1"]), ["C-1", "Chair", { Item: "Seating" }]);
  assert.deepEqual(await name(["Item", "Model", "Price"], ["1", "C-1", "20"]), ["C-1", "C-1", { Item: "1" }]);
  assert.deepEqual(await name(["Item Name", "Item Description"], ["Chair", "Oak"]), ["Chair", "Chair", { "Item Description": "Oak" }]);
});

test("a total row gives no card", async () => {
  for (const total of ["合计", "合 计", "总计", "小计", "合计：", "合计金额", "Total", "TOTAL:", "Subtotal", "Sub-total", "Sub Total", "Grand Total", "Total (USD)", "Total Amount"]) {
    for (const header of [["货号", "型号", "价格"], ["型号", "货号", "价格"], ["型号", "品名", "价格"]]) {
      assert.deepEqual((await table([header, ["8801", "K-200", "10"], [total, "", "10"], ["", total, "10"]])).length, 1, `${total} ${header}`);
    }
  }
  assert.deepEqual((await table([["型号", "价格"], ["Total-500", "10"]])).map((c) => c.model), ["Total-500"]);
  assert.equal((await table([["货号", "型号", "品名", "价格"], ["8801", "K-200", "封边机", "10"], ["8802", "", "合计", "10"]])).length, 1);
});

test("a product keeps its card when its brand or name is Total", async () => {
  const [brand] = await table([["型号", "品名", "品牌", "价格"], ["TG109", "角磨机", "TOTAL", "20"]]);
  assert.deepEqual([brand?.model, brand?.name, specs(brand)], ["TG109", "角磨机", { 品牌: "TOTAL" }]);
  const [coded] = await table([["货号", "型号", "品名", "品牌"], ["8801", "", "角磨机", "TOTAL"]]);
  assert.deepEqual([coded?.model, coded?.name], ["8801", "角磨机"]);
  const [named] = await table([["Model", "Name", "Price"], ["TG109", "Total", "20"]]);
  assert.deepEqual([named?.model, named?.name], ["TG109", "Total"]);
});
