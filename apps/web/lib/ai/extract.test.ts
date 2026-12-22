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
