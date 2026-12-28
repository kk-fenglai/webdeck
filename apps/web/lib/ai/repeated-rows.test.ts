// One model in several rows, sheets or pages: what says the same is one card, and what differs is kept, each in a card of
// its own. Then what a turn of the AI makes of two such cards. A server in this process plays the model.
import { migrated, rowsText } from "../db/test-db";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import * as XLSX from "xlsx";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { knowledgeFiles, orgs, productCards, type PageText } from "../db/schema";
import { extractContent } from "../extract/text";
import { loadApprovedCards } from "../knowledge/load";
import { selectCards } from "../knowledge/select";
import { validateValues } from "../slides/sources";

let answer: { cards: unknown[]; skipped: string[]; notes: null };
const model = createServer((req, res) => {
  req.resume().on("end", () => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "1", object: "chat.completion", created: 0, model: "test", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(answer), refusal: null } }] }));
  });
});
let extract: typeof import("./extract");
before(async () => {
  await migrated();
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { OPENAI_API_KEY: "fake-key", OPENAI_BASE_URL: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1` });
  delete process.env.WEBDECK_AI_MOCK;
  extract = await import("./extract");
  await db.insert(orgs).values({ id: "org", name: "示例公司", slug: "org" });
});
after(() => { model.close(); model.closeAllConnections(); });

type Rows = (string | number)[][];
async function pages(sheets: Record<string, Rows>): Promise<PageText[]> {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return (await extractContent(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })), "报价单.xlsx")).pages;
}
const read = async (sheets: Record<string, Rows>) => extract.cardsFromTables(await pages(sheets));
const prices = async (sheets: Record<string, Rows>) => (await read(sheets)).map((c) => `${c.model} ${c.priceRange?.value}`);
const HEAD = ["型号", "品名", "价格", "起订量"];

test("rows of one model that differ in any cell each give a card, and a row that says the same again gives none", async () => {
  assert.deepEqual(await prices({ 报价: [HEAD, ["K-200", "封边机", 1180, 10], ["K-200", "封边机", 1100, 100], ["K-200", "封边机", 1180, 10], ["K-300", "锯", 900, 1]] }), ["K-200 1180", "K-200 1100", "K-300 900"]);
  for (const [i, other] of [[1, "重型封边机"], [2, 1100], [3, 100]] as const) {
    const row = ["K-200", "封边机", 1180, 10];
    assert.equal((await read({ 报价: [HEAD, row, row.with(i, other)] })).length, 2, HEAD[i]);
  }
  assert.equal((await read({ 报价: [["型号", "电压"], ["K-200", "220 V"], ["K-200", "380 V"], ["k-200", "220 V"]] })).length, 2, "the model's case makes no difference");
});

test("between sheets it is the same, whatever the order of their columns", async () => {
  const got = await prices({
    国内: [HEAD, ["K-200", "封边机", 1180, 10]],
    同样: [["起订量", "价格", "型号", "品名"], [10, 1180, "K-200", "封边机"]],
    出口: [HEAD, ["K-200", "封边机", 1300, 10]],
  });
  assert.deepEqual(got, ["K-200 1180", "K-200 1300"]);
});

test("one model under several item numbers is still several products, and a total still none", async () => {
  const got = await read({ 报价: [["货号", "型号", "价格"], ["8801", "K-200", 10], ["8802", "K-200", 10], ["8801", "K-200", 10], ["8801", "K-200", 12], ["合计", "", 42], ["", "合计", 42]] });
  assert.deepEqual(got.map((c) => [c.specs[0].value, c.priceRange?.value]), [["8801", "10"], ["8802", "10"], ["8801", "12"]]);
});

async function upload(kind: "xlsx" | "pdf", of: PageText[]) {
  const [{ id }] = await db.insert(knowledgeFiles).values({ orgId: "org", name: `报价单.${kind}`, kind, pages: of, pageCount: of.length }).returning();
  await extract.extractCardsForFile((await extract.takeFile("org", id, "first"))!);
  return id;
}
const cardsOf = (id: string) => db.select().from(productCards).where(eq(productCards.fileId, id));

test("rows that differ only in an internal column are one card, which says nothing of it, until that column is added back", async () => {
  const id = await upload("xlsx", await pages({ 报价: [["型号", "价格", "成本价"], ["K-200", 1180, 777], ["K-200", 1180, 888]] }));
  const cards = await cardsOf(id);
  assert.equal(cards.length, 1);
  assert.doesNotMatch(rowsText(cards), /777|888|成本/);
  await extract.extractCardsForFile((await extract.takeFile("org", id, { column: "成本价" }))!);
  assert.deepEqual((await cardsOf(id)).map((c) => c.specs["成本价"].value).sort(), ["777", "888"]);
});

test("a file extracted again and again has as many cards as after the first time, and one from before gets the rows it lacked", async () => {
  const id = await upload("xlsx", await pages({ 报价: [HEAD, ["K-200", "封边机", 1180, 10], ["K-200", "封边机", 1100, 100], ["K-200", "封边机", 1180, 10]] }));
  const now = async () => (await cardsOf(id)).map((c) => c.priceRange?.value).sort();
  await db.delete(productCards).where(eq(productCards.id, (await cardsOf(id))[1].id));
  for (let i = 0; i < 3; i++) {
    await extract.extractCardsForFile((await extract.takeFile("org", id, "again"))!);
    assert.deepEqual(await now(), ["1100", "1180"]);
    assert.equal((await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.id, id)))[0].cardsExtracted, 2);
  }
});

const at = (quote: string, page = 1) => ({ page, quote });
const found = (price: string, specs: [string, string][] = [], page = 1) => ({
  model: "K-200", name: "封边机", category: null, description: null, moq: null, certs: null, leadTime: null, packing: null,
  priceRange: { value: price, source: at(`单价 ${price}`, page) }, specs: specs.map(([key, value]) => ({ key, value, source: at(`${key} ${value}`, page) })),
});
const TEXT = [{ page: 1, text: "K-200 封边机" }, { page: 2, text: "K-200 封边机" }];

test("cards the AI read follow the same rule: another price is kept, the same facts on another page are one card", async () => {
  answer = { cards: [found("USD 1180", [["功率", "3 kW"], ["电压", "380 V"]]), found("USD 1100"), found("USD 1180", [["电压", "380 V"], ["功率", "3 kW"]], 2)], skipped: [], notes: null };
  assert.deepEqual((await cardsOf(await upload("pdf", TEXT))).map((c) => c.priceRange?.value), ["USD 1180", "USD 1100"]);
});

test("cards the AI read that differ only in something internal are one card without it", async () => {
  answer = { cards: [found("USD 1180", [["成本价", "777"]]), found("USD 1180", [["成本价", "888"]])], skipped: [], notes: null };
  const cards = await cardsOf(await upload("pdf", TEXT));
  assert.equal(cards.length, 1);
  assert.doesNotMatch(JSON.stringify(cards), /777|888|成本/);
});

test("two cards of one model both go to the AI, and a price counts only for the card it cites", async () => {
  await db.delete(productCards);
  await upload("xlsx", await pages({ 报价: [HEAD, ["K-200", "封边机", 1180, 10], ["K-200", "封边机", 1100, 100]] }));
  await db.update(productCards).set({ approved: true });
  const { cards } = selectCards(await loadApprovedCards("org"), { message: "写 K-200 的报价", context: "", cited: [] });
  assert.deepEqual(cards.map((c) => c.priceRange!.value).sort(), ["1100", "1180"]);
  const cite = (cardId: string, value: number) => validateValues([{ key: "p", label: "价格", value, source: { kind: "card", cardId, field: "priceRange" }, edited: null }], [], "", cards);
  for (const card of cards) for (const price of [1100, 1180]) {
    const own = card.priceRange!.value === String(price), { values, dropped } = cite(card.id, price);
    assert.deepEqual([values.length, dropped.map((d) => d.reason.code)], own ? [1, []] : [0, ["value.notOnCard"]]);
  }
});
