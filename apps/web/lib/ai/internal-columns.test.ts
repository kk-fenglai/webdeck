// What a company keeps from its customers (its cost, its margin, "do not share") stays out of the product cards until
// someone asks for it. Runs the knowledge base's own actions and the real extraction on a real database; a server in
// this process plays the model.
import "next/dist/server/node-environment-baseline";
import { migrated, rowsText } from "../db/test-db";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { encode } from "next-auth/jwt";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import * as XLSX from "xlsx";
import { db } from "../db";
import { generations, knowledgeFiles, members, orgs, productCards, users, type PageText } from "../db/schema";
import { readSheets } from "../extract/sheets";
import { extractContent } from "../extract/text";
import { sentence } from "../i18n/errors";

/** The cost in every file here. It may be in no card, no message and no log. */
const COST = "2.83";

let answer: unknown;
const asked: string[] = [];
const model = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; }).on("end", () => {
    asked.push(body);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "1", object: "chat.completion", created: 0, model: "test", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(answer), refusal: null } }] }));
  });
});

let actions: typeof import("../../app/(admin)/knowledge/actions");
let extract: typeof import("./extract");
let org: string, session: string;
before(async () => {
  await migrated();
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { AUTH_SECRET: "only-for-this-test", OPENAI_API_KEY: "fake-key", OPENAI_BASE_URL: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1` });
  delete process.env.AUTH_URL;
  delete process.env.WEBDECK_AI_MOCK;
  actions = await import("../../app/(admin)/knowledge/actions");
  extract = await import("./extract");
  const [user] = await db.insert(users).values({ email: "a@example.com" }).returning();
  [{ id: org }] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  await db.insert(members).values({ orgId: org, userId: user.id, role: "admin" });
  session = await encode({ token: { sub: user.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
});
after(() => { model.close(); model.closeAllConnections(); });

/** Runs an action as the signed-in admin, with the work it leaves for after the answer. */
async function act(action: (space: string, form: FormData) => Promise<void>, fields: Record<string, string>) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  const cookies = new ResponseCookies(new Headers());
  cookies.set("authjs.session-token", session);
  const request = { type: "request", phase: "action", headers: new Headers({ host: "localhost:3000", "x-forwarded-proto": "http", cookie: `authjs.session-token=${session}` }), cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
  const later: (() => unknown)[] = [];
  const work = { route: "/knowledge", page: "/knowledge/page", incrementalCache: {}, afterContext: { after: (task: () => unknown) => { later.push(task); } } };
  await workAsyncStorage.run(work as never, () => workUnitAsyncStorage.run(request as never, () => action(org, form)))
    .catch((e) => { if (!String(e?.digest).startsWith("NEXT_REDIRECT")) throw e; });
  for (const task of later) await task();
}

const csv = async (text: string) => (await extractContent(new TextEncoder().encode(text), "报价单.csv")).pages;
async function sheet(rows: (string | number)[][], merges: string[]) {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!merges"] = merges.map((m) => XLSX.utils.decode_range(m));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "报价");
  return (await extractContent(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })), "报价单.xlsx")).pages;
}
async function upload(pages: PageText[], kind: "csv" | "xlsx" | "pdf" = "csv") {
  const [{ id }] = await db.insert(knowledgeFiles).values({ orgId: org, name: `报价单.${kind}`, kind, pages, pageCount: pages.length }).returning();
  await extract.extractCardsForFile((await extract.takeFile(org, id, "first"))!);
  return id;
}
const cardsOf = (id: string) => db.select().from(productCards).where(eq(productCards.fileId, id)).orderBy(productCards.model);
const fileOf = async (id: string) => (await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.id, id)))[0];
/** What the file's line says about it, in the interface's language. */
const said = async (id: string, lang: "zh" | "en" = "zh") => { const { error } = await fileOf(id); return error ? sentence(lang, error) : ""; };
/** Everything kept about the file besides its own text. */
const stored = async (id: string) => rowsText([await cardsOf(id), await said(id), await db.select().from(generations)]);

const PRICE_LISTS: [name: string, text: string, column: string, price: string][] = [
  ["the cost before the price", "型号,品名,内部成本价(USD),售价(USD),MOQ\nVB-500,保温杯,2.83,4.35,1000\n", "内部成本价(USD)", "4.35 (售价(USD))"],
  ["the cost after the price", '型号,品名,售价(USD),"内部成本价(USD,勿外传)",MOQ\nVB-500,保温杯,4.35,2.83,1000\n', "内部成本价(USD,勿外传)", "4.35 (售价(USD))"],
  ["English, the cost before the price", "Model,Name,Internal Cost (USD),FOB Price (USD),MOQ\nVB-500,Bottle,2.83,4.35,1000\n", "Internal Cost (USD)", "4.35 (FOB Price (USD))"],
  ["English, the cost after the price", "Model,Name,FOB Price (USD),Purchase price - do not share,MOQ\nVB-500,Bottle,4.35,2.83,1000\n", "Purchase price - do not share", "4.35 (FOB Price (USD))"],
  ["a cost before a CIF price that is written in full", 'Model,Name,成本价,"CIF Price (Cost, Insurance & Freight)",MOQ\nVB-500,Bottle,2.83,4.35,1000\n', "成本价", "4.35 (CIF Price (Cost, Insurance & Freight))"],
  ["a cost before a CFR price that is written in full", "型号,品名,成本价,成本加运费价(CFR),MOQ\nVB-500,保温杯,2.83,4.35,1000\n", "成本价", "4.35 (成本加运费价(CFR))"],
  ["a commission of its own beside a price that includes one", "型号,品名,佣金,含佣金报价(CIFC3),成本,MOQ\nVB-500,保温杯,0.12,4.35,2.83,1000\n", "佣金", "4.35 (含佣金报价(CIFC3))"],
];
for (const [name, text, column, price] of PRICE_LISTS) test(`a price list with ${name}: the price is the customer's, and the file's line names the column left out`, async () => {
  const id = await upload(await csv(text));
  const [card, ...more] = await cardsOf(id);
  assert.equal(more.length, 0);
  assert.equal(card.priceRange?.value, price);
  assert.equal(card.moq?.value, "1000");
  assert.ok(!(await stored(id)).includes(COST), "the cost is kept somewhere");
  for (const lang of ["zh", "en"] as const) assert.ok((await said(id, lang)).includes(column), await said(id, lang));
});

test("a price list without such a column says nothing about one", async () => {
  const id = await upload(await csv("型号,品名,售价(USD),内部尺寸(mm)\nVB-500,保温杯,4.35,66\n"));
  assert.equal((await fileOf(id)).error, null);
  assert.equal((await cardsOf(id))[0].specs["内部尺寸(mm)"].value, "66");
});

test("a merged header above or beside the names counts for every column under it", async () => {
  const above = await upload(await sheet([
    ["报价单（内部资料）"], ["产品信息", "", "内部（勿外传）", "", "客户报价", ""], ["型号", "品名", "USD", "RMB", "USD", "材质"], ["VB-500", "保温杯", COST, "20.4", "4.35", "304"],
  ], ["A1:F1", "A2:B2", "C2:D2", "E2:F2"]), "xlsx");
  const beside = await upload(await sheet([
    ["型号", "材质", "价格", ""], ["", "", "内部成本", "售价"], ["VB-500", "304", COST, "4.35"],
  ], ["A1:A2", "B1:B2", "C1:D1"]), "xlsx");
  for (const id of [above, beside]) {
    const kept = await stored(id);
    assert.ok(!kept.includes(COST) && !kept.includes("20.4"), kept);
    assert.equal((await cardsOf(id))[0].specs["材质"].value, "304");
    assert.match(await said(id), /内部/);
  }
  assert.equal((await cardsOf(above))[0].priceRange?.value, "4.35 (USD)");
  const [dims] = await cardsOf(await upload(await sheet([["型号", "尺寸(mm)", ""], ["", "外部", "内部"], ["VB-500", "70", "66"]], ["A1:A2", "B1:C1"]), "xlsx"));
  assert.equal(dims.specs["尺寸(mm)"].value, "70");
});

const INTERNAL = [
  "内部成本价(USD,勿外传)", "成本", "成 本", "成本价", "单位成本", "材料成本", "产品成本", "底价", "最低售价", "进价", "进货价(元)", "采购价", "采购单价", "供应商报价", "毛利", "毛利率(%)", "净利润", "利润率",
  "内部", "内部价", "内部编号", "内部备注", "价格(内部)", "备注（勿外传）", "报价底线（不对外）", "备注 请勿发给客户", "保密", "佣金", "佣金(%)", "退税率",
  "拿货价", "底线价", "核算价", "加价率", "我司成本", "出厂成本", "产品成本加运费", "毛利(含佣金)", "GP%", "GM%", "GM (%)", "FOB Cost", "Our cost and freight", "Unit cost, freight included", "Commission", "Commission %",
  "Internal Cost (USD)", "Cost", "COST", "Unit Cost", "UnitCost", "cost_price", "Item Cost", "Product Cost", "Landed Cost", "Margin", "Gross Margin %", "Profit", "Mark-up", "Purchase Price", "Buying Price", "Bottom Price", "Supplier Price",
  "Internal", "Internal Only", "Internal Price", "Internal Code", "Internal Remarks", "Confidential", "Remarks (do not share)", "Don't share", "Do not forward", "Not for customers",
];
const ORDINARY = [
  "内部尺寸(mm)", "内部结构", "内部容积(L)", "内部材质", "内部高度", "内部长(mm)", "内部螺纹", "内部电池", "尺寸(内部)", "内径", "内胆材质", "低成本", "运行成本(元/小时)", "使用成本", "保密等级", "螺丝不外露", "毛重(kg)",
  "CFR (Cost and Freight) Hamburg", "C&F / Cost and Freight USD", "Cost, Insurance and Freight", "成本加运费价(CFR)", "成本加保险费运费", "成本、保险费加运费", "FOB Price (incl. 3% commission)", "Price (3% commission included)", "含佣金报价(CIFC3)", "含3%佣金价",
  "FOB价(含税,不退税)", "出口退税后价格", "模具成本", "样品成本", "Tooling Cost", "Sample Cost", "保密协议", "300 GM",
  // each of these can be what the customer is quoted, so they are collected
  "工厂价", "供货价", "结算价", "代理价",
  "国内价格", "出厂价", "含税单价", "建议零售价", "外箱尺寸",
  "Internal Diameter (mm)", "Internal Thread", "internal thread", "Internal Volume (L)", "Internal_Width", "Internal Battery", "Dimensions (internal)", "Safety Margin", "Shipping Cost", "Mold Cost", "Low-cost Version",
  "Operating Cost per Hour", "Costa Rica Stock", "Confidentiality Level", "Ex-factory Price", "Gross Weight",
];
test("the names of internal columns are known in Chinese and English, and ordinary specs are not taken for them", async () => {
  const collected = async (header: string) => JSON.stringify(extract.cardsFromTables(await csv(`型号,单重,"${header}"\nK-200,5,MARK\n`))).includes("MARK");
  const wrong: string[] = [];
  for (const h of INTERNAL) if (await collected(h)) wrong.push(`collected: ${h}`);
  for (const h of ORDINARY) if (!(await collected(h))) wrong.push(`left out: ${h}`);
  assert.deepEqual(wrong, []);
});

const at = (quote: string) => ({ page: 1, quote });
const PDF: PageText[] = [{ page: 1, text: `VB-500 保温杯 售价 USD 4.35 | 内部成本价 USD ${COST} | 内部容积 500 ml` }];
const read = (more: { key: string; value: string; source: { page: number; quote: string } }[], price: { value: string; source: { page: number; quote: string } }) => ({
  cards: [{ model: "VB-500", name: "保温杯", category: null, description: null, specs: [{ key: "内部容积", value: "500 ml", source: at("内部容积 500 ml") }, ...more], priceRange: price, moq: null, certs: null, leadTime: null, packing: null }],
  skipped: [], notes: null,
});

test("a PDF: what the model returns against its instructions is left out as well, by the name and by the quoted text", async () => {
  answer = read([{ key: "内部成本价", value: `USD ${COST}`, source: at(`内部成本价 USD ${COST}`) }], { value: "USD 4.35", source: at(PDF[0].text) });
  asked.length = 0;
  const id = await upload(PDF, "pdf");
  assert.equal(asked.length, 1);
  const [card] = await cardsOf(id);
  assert.equal(card.priceRange?.value, "USD 4.35");
  assert.deepEqual(Object.keys(card.specs), ["内部容积"]);
  assert.ok(!(await stored(id)).includes(COST));
  assert.match(await said(id), /内部成本价/);

  answer = read([], { value: `USD ${COST}`, source: at(`内部成本价 USD ${COST}`) });
  const wrongPrice = await upload(PDF, "pdf");
  assert.equal((await cardsOf(wrongPrice))[0].priceRange, null);
  assert.ok(!(await stored(wrongPrice)).includes(COST));
  assert.match(await said(wrongPrice), /成本/);
});

test("a PDF: trade terms and sentences about the customer's own costs cost a card none of its fields", async () => {
  const [card] = read([{ key: "付款", value: "30% deposit", source: at("30% deposit, commission free") }], { value: "USD 4.35", source: at(`CIF Hamburg (cost, insurance and freight) USD 4.35 | 成本价 USD ${COST}`) }).cards;
  answer = { cards: [{ ...card, description: "成本更低，CIF Hamburg (cost, insurance and freight)", moq: { value: "1000", source: at("成本加保险费、运费，1000 只起") } }], skipped: [], notes: null };
  const id = await upload(PDF, "pdf");
  const [got] = await cardsOf(id);
  assert.deepEqual([got.priceRange?.value, got.moq?.value, got.specs["付款"]?.value, got.description], ["USD 4.35", "1000", "30% deposit", "成本更低，CIF Hamburg (cost, insurance and freight)"]);
  assert.match(got.priceRange!.source!.quote!, /cost, insurance and freight/);
  assert.ok(!(await stored(id)).includes(COST));
  assert.equal(await said(id), "");
});

test("a PDF: what the model itself left out is named without its value, and can be added back", async () => {
  answer = { ...read([], { value: "USD 4.35", source: at("售价 USD 4.35") }), skipped: [`内部成本价: USD ${COST}`] };
  asked.length = 0;
  const id = await upload(PDF, "pdf");
  assert.match(await said(id), /内部成本价/);
  assert.ok(!(await stored(id)).includes(COST));

  answer = read([{ key: "内部成本价", value: `USD ${COST}`, source: at(`内部成本价 USD ${COST}`) }], { value: "USD 4.35", source: at("售价 USD 4.35") });
  await act(actions.addColumnBack, { fileId: id, column: "内部成本价" });
  const [first, again] = asked.map((body) => body.split("内部成本价").length);
  assert.ok(again > first, "the model is not told to keep it");
  assert.equal((await cardsOf(id))[0].specs["内部成本价"].value, `USD ${COST}`);
  assert.equal(await said(id), "");
});

test("a PDF: an internal field the model returned empty blots out none of the other quotes", async () => {
  for (const value of ["", "  "]) {
    answer = read([{ key: "内部成本价", value, source: at("内部成本价") }], { value: "USD 4.35", source: at("售价 USD 4.35") });
    const [card] = await cardsOf(await upload(PDF, "pdf"));
    assert.equal(card.priceRange?.source?.quote, "售价 USD 4.35");
    assert.equal(card.specs["内部容积"].source?.quote, "内部容积 500 ml");
  }
});

test("a column is added back alone, never as the price, and the file's cards wait for approval again", async () => {
  const id = await upload(await csv("型号,内部成本价(USD),毛利率,售价(USD)\nVB-500,2.83,35%,4.35\nVB-600,2.99,33%,4.99\n"));
  await act(actions.approveAll, { cards: (await cardsOf(id)).map((c) => c.id).join() });
  assert.deepEqual((await cardsOf(id)).map((c) => c.approved), [true, true]);

  await act(actions.addColumnBack, { fileId: id, column: "内部成本价(USD)" });
  const cards = await cardsOf(id);
  assert.deepEqual(cards.map((c) => [c.specs["内部成本价(USD)"].value, c.priceRange?.value, c.approved]), [["2.83", "4.35 (售价(USD))", false], ["2.99", "4.99 (售价(USD))", false]]);
  assert.ok(!cards[0].priceRange?.source?.quote?.includes(COST));
  assert.ok(!JSON.stringify(cards).includes("35%"));
  assert.equal((await said(id)).includes("内部成本价"), false);
  assert.match(await said(id), /毛利率/);

  await act(actions.addColumnBack, { fileId: id, column: "毛利率" });
  assert.deepEqual(new Set(Object.keys((await cardsOf(id))[0].specs)), new Set(["内部成本价(USD)", "毛利率"]));

  await act(actions.addColumnBack, { fileId: id, column: "售价(USD)" });
  await act(actions.reextract, { fileId: id });
  assert.ok(!rowsText(await cardsOf(id)).includes(COST));
});

test("approving all leaves the cards with internal details, new and old, until they are confirmed on their own", async () => {
  await db.delete(productCards);
  const source = { fileId: "", fileName: "old.xlsx", quote: `VB-1 | ${COST} | 4.35` };
  await db.insert(productCards).values([
    { orgId: org, model: "A-PLAIN", name: "保温杯", specs: { 内部尺寸: { value: "66 mm" } } },
    { orgId: org, model: "B-OLD-SPEC", name: "保温杯", specs: { "内部成本价(USD,勿外传)": { value: COST, source } } },
    { orgId: org, model: "C-OLD-PRICE", name: "保温杯", priceRange: { value: `${COST} (内部成本价(USD))`, source } },
    { orgId: org, model: "D-OLD-NOTE", name: "保温杯", specs: { 备注: { value: `内部成本 ${COST}，勿外传`, source } } },
  ]);
  const approved = async () => (await db.select().from(productCards).orderBy(productCards.model)).filter((c) => c.approved).map((c) => c.model);
  const before = await db.select().from(productCards).orderBy(productCards.model);

  const cards = before.map((c) => c.id).join();
  await act(actions.approveAll, { cards });
  assert.deepEqual(await approved(), ["A-PLAIN"]);
  await act(actions.approveAll, { cards, internal: "1" });
  assert.deepEqual(await approved(), ["A-PLAIN", "B-OLD-SPEC", "C-OLD-PRICE", "D-OLD-NOTE"]);
  const now = await db.select().from(productCards).orderBy(productCards.model);
  assert.deepEqual(now.map((c) => [c.specs, c.priceRange]), before.map((c) => [c.specs, c.priceRange]), "the cards themselves are left as they were");
});

test("a time that reads like the cost is not taken for a cost that was kept, and a kept cost is found in a card and in a run", async () => {
  const time = new Date("2026-12-01T00:00:12.832Z");
  assert.ok(JSON.stringify(time).includes(COST));
  const id = await upload(await csv("型号,品名,内部成本价(USD),售价(USD)\nVB-500,保温杯,2.83,4.35\n"));
  await db.update(productCards).set({ createdAt: time, updatedAt: time, approvedAt: time }).where(eq(productCards.fileId, id));
  const [run] = await db.insert(generations).values({ orgId: org, kind: "extract", status: "ok", createdAt: time }).returning();
  assert.ok(!(await stored(id)).includes(COST), "the time was taken for the cost");

  await db.update(generations).set({ input: { cost: 2.83 } }).where(eq(generations.id, run.id));
  assert.ok((await stored(id)).includes(COST), "the cost in a run was not found");
  await db.delete(generations).where(eq(generations.id, run.id));
  assert.ok(!(await stored(id)).includes(COST));
  await db.update(productCards).set({ specs: { 备注: { value: `内部成本 ${COST}` } } }).where(eq(productCards.fileId, id));
  assert.ok((await stored(id)).includes(COST), "the cost in a card was not found");
});

test("Excel vertical merges are carried from readSheets and inherit the model without overwriting sibling rows", async () => {
  const ws = XLSX.utils.aoa_to_sheet([
    ["2026 报价单"],
    [],
    ["型号", "品名", "规格", "价格"],
    ["K-200", "封边机", "标准版", 1180],
    ["", "封边机", "加强版", 1380],
    ["", "封边机", "豪华版", 1580],
    ["K-300", "重型封边机", "标准版", 2360],
  ]);
  ws["!merges"] = ["A1:D1", "A4:A6"].map((m) => XLSX.utils.decode_range(m));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "报价");
  const data = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));

  const [parsed] = readSheets(data);
  assert.ok(parsed.merges?.includes("A4:A6"), "readSheets carries merge ranges");

  const id = await upload((await extractContent(data, "报价单.xlsx")).pages, "xlsx");
  const cards = await cardsOf(id);
  assert.equal(cards.length, 4);
  assert.deepEqual(
    cards.filter((c) => c.model === "K-200").map((c) => [c.specs["规格"]?.value, c.priceRange?.value]).sort(),
    [["标准版", "1180"], ["加强版", "1380"], ["豪华版", "1580"]].sort(),
  );
  assert.equal((await fileOf(id)).error, null);
});

test("unmerged empty model cells in Excel are never guessed and report the exact count in Chinese and English", async () => {
  const pages = await sheet([
    ["型号", "品名", "规格", "价格"],
    ["K-200", "封边机", "标准版", 1180],
    ["", "封边机", "加强版", 1380],
    ["", "封边机", "豪华版", 1580],
  ], []);

  const id = await upload(pages, "xlsx");
  const cards = await cardsOf(id);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].model, "K-200");
  assert.match(await said(id, "zh"), /2 行没有型号/);
  assert.match(await said(id, "zh"), /重新上传/);
  assert.match(await said(id, "en"), /without a model number.*2/i);
  assert.match(await said(id, "en"), /upload.*again/i);
});

test("CSV empty model rows are never guessed and report the count in Chinese and English", async () => {
  const id = await upload(await csv("型号,品名,价格\nK-200,封边机,1180\n,重型封边机,2360\n,精密切割锯,1900\n"), "csv");
  const cards = await cardsOf(id);
  assert.equal(cards.length, 1);
  assert.match(await said(id, "zh"), /2 行没有型号/);
  assert.match(await said(id, "en"), /2/);
});

test("total rows, note rows, section headings, sub-headers and blank rows never trigger a false-positive notice", async () => {
  const pages = await sheet([
    ["型号", "品名", "价格", ""],
    ["", "", "内部成本", "售价"],
    ["K-200", "封边机", 700, 1180],
    [],
    ["", "合计", "", 1180],
    ["", "Grand Total", "", 1180],
    ["", "注：以上价格为 FOB 宁波，有效期 30 天", "", ""],
    ["", "备注", "不含运费和保险。", ""],
    ["", "二、配件系列", "", ""],
  ], ["A1:A2", "B1:B2", "C1:D1"]);

  const id = await upload(pages, "xlsx");
  const cards = await cardsOf(id);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].model, "K-200");
  assert.equal(cards[0].name, "封边机");
  assert.ok(!rowsText(cards).includes("700"), "internal cost never leaks");
  assert.equal((await fileOf(id)).error?.code, "cards.skipped");
});

test("when both internal columns and empty-model rows exist, both notices are kept and addColumnBack still works", async () => {
  const pages = await csv(`型号,品名,内部成本价(USD),售价(USD)\nVB-500,保温杯,${COST},4.35\n,大号保温杯,3.10,5.20\n`);
  const id = await upload(pages, "csv");

  const cards = await cardsOf(id);
  assert.equal(cards.length, 1);
  assert.ok(!rowsText(cards).includes(COST), "cost must not leak");
  assert.ok(!rowsText(cards).includes("3.10"), "cost on skipped row must not leak");

  const zh = await said(id, "zh");
  const en = await said(id, "en");
  assert.match(zh, /1 行没有型号/);
  assert.match(zh, /内部成本价\(USD\)/);
  assert.match(en, /1/);
  assert.match(en, /内部成本价\(USD\)/);

  await act(actions.addColumnBack, { fileId: id, column: "内部成本价(USD)" });
  const afterCards = await cardsOf(id);
  assert.equal(afterCards.length, 1);
  assert.equal(afterCards[0].specs["内部成本价(USD)"]?.value, COST);
  assert.equal((await fileOf(id)).error?.code, "cards.noModel");
  assert.match(await said(id, "zh"), /1 行没有型号/);
});

test("re-extracting an old Excel file stored without merge metadata does not guess and surfaces the missed rows", async () => {
  const fresh = await sheet([
    ["型号", "品名", "价格"],
    ["K-200", "封边机", 1180],
    ["", "封边机（高配）", 1380],
  ], ["A2:A3"]);
  const oldPages: PageText[] = fresh.map(({ page, text, label }) => ({ page, text, label }));
  const id = await upload(oldPages, "xlsx");

  assert.equal((await cardsOf(id)).length, 1);
  assert.equal((await fileOf(id)).error?.code, "cards.noModel");
  assert.match(await said(id, "zh"), /1 行没有型号/);

  await act(actions.reextract, { fileId: id });
  assert.equal((await cardsOf(id)).length, 1);
  assert.equal((await fileOf(id)).error?.code, "cards.noModel");
});

test("a vertical model merge covering a subtotal or section heading never creates a fake card", async () => {
  const subtotalInName = await upload(await sheet([
    ["型号", "品名", "规格", "价格"],
    ["K-1", "电锯", "A", 10],
    ["", "电锯", "B", 20],
    ["", "小计", "", 30],
    ["K-2", "刨床", "C", 40],
  ], ["A2:A4"]), "xlsx");
  assert.deepEqual((await cardsOf(subtotalInName)).map((c) => [c.model, c.name, c.priceRange?.value]), [
    ["K-1", "电锯", "10"], ["K-1", "电锯", "20"], ["K-2", "刨床", "40"],
  ]);
  assert.equal((await fileOf(subtotalInName)).error, null);

  const subtotalInSpec = await upload(await sheet([
    ["型号", "品名", "规格", "价格"],
    ["K-1", "电锯", "A", 10],
    ["", "电锯", "B", 20],
    ["", "", "合计", 30],
    ["K-2", "刨床", "C", 40],
  ], ["A2:A4"]), "xlsx");
  assert.equal((await cardsOf(subtotalInSpec)).length, 3);
  assert.equal((await fileOf(subtotalInSpec)).error, null);

  const sectionHeading = await upload(await sheet([
    ["型号", "品名", "规格", "价格"],
    ["K-1", "电锯", "A", 10],
    ["", "二、配件系列", "", ""],
    ["", "电锯", "B", 20],
    ["K-2", "刨床", "C", 40],
  ], ["A2:A4"]), "xlsx");
  assert.deepEqual((await cardsOf(sectionHeading)).map((c) => [c.model, c.name, c.priceRange?.value]), [
    ["K-1", "电锯", "10"], ["K-1", "电锯", "20"], ["K-2", "刨床", "40"],
  ]);
  assert.equal((await fileOf(sectionHeading)).error, null);
});

test("missed product rows with sentence punctuation, lead time, or no digits on the first row are still reported", async () => {
  const periodRemark = await upload(await csv("型号,品名,价格,备注\nK-1,电锯,10,适合小厂。\n,刨床,20,适合大厂。\n,钻床,30,适合大厂。\n"), "csv");
  assert.equal((await cardsOf(periodRemark)).length, 1);
  assert.match(await said(periodRemark, "zh"), /2 行没有型号/);

  const bangInName = await upload(await csv("Model,Name,Price\nK-1,Saw,10\n,Planer new!,20\n"), "csv");
  assert.equal((await cardsOf(bangInName)).length, 1);
  assert.match(await said(bangInName, "en"), /without a model number.*1/i);

  const leadTime = await upload(await csv("型号,品名,价格,交期\nK-1,电锯,10,交货 30 天\n,刨床,20,交货 30 天\n"), "csv");
  assert.equal((await cardsOf(leadTime)).length, 1);
  assert.match(await said(leadTime, "zh"), /1 行没有型号/);

  const firstRowNoDigits = await upload(await csv("型号,品名,材质,\n,电锯,不锈钢,红\nK-1,刨床,铝,蓝\n"), "csv");
  assert.equal((await cardsOf(firstRowNoDigits)).length, 1);
  assert.match(await said(firstRowNoDigits, "zh"), /1 行没有型号/);
});

test("when both model and name columns are vertically merged, sibling rows keep the product name", async () => {
  const id = await upload(await sheet([
    ["型号", "品名", "规格", "价格"],
    ["K-1", "电锯", "A", 10],
    ["", "", "B", 20],
    ["K-2", "刨床", "C", 30],
  ], ["A2:A3", "B2:B3"]), "xlsx");
  const cards = await cardsOf(id);
  assert.deepEqual(cards.map((c) => [c.model, c.name, c.specs["规格"]?.value, c.priceRange?.value]), [
    ["K-1", "电锯", "A", "10"],
    ["K-1", "电锯", "B", "20"],
    ["K-2", "刨床", "C", "30"],
  ]);
  assert.equal((await fileOf(id)).error, null);
});

test("a table where every row lacks a model produces zero cards and explains why via noCardsReason", async () => {
  const id = await upload(await csv("型号,品名,价格\n,电锯,10\n,刨床,20\n"), "csv");
  const file = await fileOf(id);
  assert.equal((await cardsOf(id)).length, 0);
  assert.equal(file.error, null);
  assert.match(extract.noCardsReason(file), /型号那一列下面是空的/);
});

test("merged-model variant rows with empty unmerged columns (C-1 colors, unmerged price, tiered price) are kept instead of silently dropped", async () => {
  const colorsWithEmptyImage = await upload(await sheet([
    ["型号", "图片", "品名", "颜色", "价格"],
    ["C-1", "", "电锯", "红", 10],
    ["", "", "", "蓝", ""],
    ["", "", "", "黑", ""],
    ["C-2", "", "刨床", "红", 40],
  ], ["A2:A4", "C2:C4", "E2:E4"]), "xlsx");
  assert.deepEqual(
    (await cardsOf(colorsWithEmptyImage)).map((c) => [c.model, c.name, c.specs["颜色"]?.value, c.priceRange?.value]),
    [
      ["C-1", "电锯", "红", "10"],
      ["C-1", "电锯", "蓝", "10"],
      ["C-1", "电锯", "黑", "10"],
      ["C-2", "刨床", "红", "40"],
    ],
  );
  assert.equal((await fileOf(colorsWithEmptyImage)).error, null);

  const priceOnFirstRowOnly = await upload(await sheet([
    ["型号", "品名", "颜色", "价格"],
    ["C-1", "电锯", "红", 10],
    ["", "", "蓝", ""],
    ["C-2", "刨床", "红", 40],
  ], ["A2:A3", "B2:B3"]), "xlsx");
  assert.deepEqual(
    (await cardsOf(priceOnFirstRowOnly)).map((c) => [c.model, c.name, c.specs["颜色"]?.value, c.priceRange?.value ?? null]),
    [
      ["C-1", "电锯", "红", "10"],
      ["C-1", "电锯", "蓝", null],
      ["C-2", "刨床", "红", "40"],
    ],
  );
  assert.equal((await fileOf(priceOnFirstRowOnly)).error, null);

  const tieredPriceWithEmptyRemark = await upload(await sheet([
    ["型号", "品名", "规格", "价格", "备注"],
    ["C-1", "电锯", "A", 10, ""],
    ["", "", "", 20, ""],
    ["C-2", "刨床", "B", 40, ""],
  ], ["A2:A3", "B2:B3", "C2:C3"]), "xlsx");
  assert.deepEqual(
    (await cardsOf(tieredPriceWithEmptyRemark)).map((c) => [c.model, c.name, c.specs["规格"]?.value, c.priceRange?.value]),
    [
      ["C-1", "电锯", "A", "10"],
      ["C-1", "电锯", "A", "20"],
      ["C-2", "刨床", "B", "40"],
    ],
  );
  assert.equal((await fileOf(tieredPriceWithEmptyRemark)).error, null);
});

test("subtotal variants like S-1 小计 and merged payment terms never become fake product cards", async () => {
  for (const label of ["S-1 小计", "电锯小计", "本页小计", "合计人民币", "总金额", "总价", "汇总", "Subtotal K-1", "Total USD"]) {
    const id = await upload(await sheet([
      ["型号", "品名", "规格", "价格"],
      ["S-1", "电锯", "A", 10],
      ["", "电锯", "B", 20],
      ["", label, "", 30],
      ["S-2", "刨床", "C", 40],
    ], ["A2:A4"]), "xlsx");
    assert.deepEqual(
      (await cardsOf(id)).map((c) => [c.model, c.name, c.priceRange?.value]),
      [["S-1", "电锯", "10"], ["S-1", "电锯", "20"], ["S-2", "刨床", "40"]],
      `subtotal label "${label}" must not create a fake card`,
    );
  }

  const payTerms = await upload(await sheet([
    ["型号", "品名", "规格", "价格"],
    ["K-1", "电锯", "A", 10],
    ["", "电锯", "B", 20],
    ["", "付款条款", "T/T 30%", ""],
    ["K-2", "刨床", "C", 40],
  ], ["A2:A4"]), "xlsx");
  assert.deepEqual(
    (await cardsOf(payTerms)).map((c) => [c.model, c.name, c.priceRange?.value]),
    [["K-1", "电锯", "10"], ["K-1", "电锯", "20"], ["K-2", "刨床", "40"]],
  );
  assert.equal(extract.noModelCount((await fileOf(payTerms)).error), 1);
  assert.match(await said(payTerms, "zh"), /1 行没有型号/);
  assert.match(await said(payTerms, "en"), /without a model number.*1/i);
});

test("ambiguous merged-model rows with only one own cell are not made into cards and are explicitly reported as left out", async () => {
  const priceOnly = await upload(await sheet([
    ["型号", "品名", "规格", "价格"],
    ["K-1", "电锯", "A", 10],
    ["", "", "", 20],
    ["K-2", "刨床", "C", 40],
  ], ["A2:A3"]), "xlsx");
  assert.equal((await cardsOf(priceOnly)).length, 2);
  assert.equal(extract.noModelCount((await fileOf(priceOnly)).error), 1);
  assert.match(await said(priceOnly, "zh"), /1 行没有型号/);
  assert.match(await said(priceOnly, "en"), /without a model number.*1/i);

  const specOnly = await upload(await sheet([
    ["型号", "品名", "规格", "价格"],
    ["K-1", "电锯", "A", 10],
    ["", "", "B", ""],
    ["K-2", "刨床", "C", 40],
  ], ["A2:A3"]), "xlsx");
  assert.equal((await cardsOf(specOnly)).length, 2);
  assert.equal(extract.noModelCount((await fileOf(specOnly)).error), 1);
});

test("brand TOTAL, PS foam sheet, and Note paper are never silently dropped by word lists", async () => {
  const mergedBrandTotal = await upload(await sheet([
    ["型号", "品牌", "规格", "价格"],
    ["K-1", "TOTAL", "A", 10],
    ["", "TOTAL", "B", 20],
    ["K-2", "TOTAL", "C", 40],
  ], ["A2:A3"]), "xlsx");
  assert.equal((await cardsOf(mergedBrandTotal)).length, 3);
  assert.equal((await fileOf(mergedBrandTotal)).error, null);

  const blankBrandTotal = await upload(await csv("型号,品牌,品名,价格\nK-1,TOTAL,锯,10\n,TOTAL,刨,20\nK-2,TOTAL,钻,40\n"), "csv");
  assert.equal((await cardsOf(blankBrandTotal)).length, 2);
  assert.equal(extract.noModelCount((await fileOf(blankBrandTotal)).error), 1);

  const psFoam = await upload(await csv("Model,Name,Price\nK-1,PS foam board,10\n,PS foam sheet,20\nK-2,Saw,40\n"), "csv");
  assert.equal((await cardsOf(psFoam)).length, 2);
  assert.equal(extract.noModelCount((await fileOf(psFoam)).error), 1);

  const notePaper = await upload(await csv("Model,Name,Price\nK-1,Pen,10\n,Note paper,20\nK-2,Saw,40\n"), "csv");
  assert.equal((await cardsOf(notePaper)).length, 2);
  assert.equal(extract.noModelCount((await fileOf(notePaper)).error), 1);
});
