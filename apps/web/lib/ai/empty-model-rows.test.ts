// Price list rows with an empty model: Excel vertical merges inherit the model above, unmerged blanks and CSV rows are
// never guessed and are reported with a count and next step, and totals / notes / blank rows are never false positives.
import "next/dist/server/node-environment-baseline";
import { migrated, rowsText } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { encode } from "next-auth/jwt";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import * as XLSX from "xlsx";
import { db } from "../db";
import { knowledgeFiles, members, orgs, productCards, users, type PageText } from "../db/schema";
import { readSheets } from "../extract/sheets";
import { extractContent } from "../extract/text";
import { sentence } from "../i18n/errors";

let actions: typeof import("../../app/(admin)/knowledge/actions");
let extract: typeof import("./extract");
let org: string, session: string;

before(async () => {
  await migrated();
  process.env.AUTH_SECRET = "only-for-this-test";
  delete process.env.AUTH_URL;
  actions = await import("../../app/(admin)/knowledge/actions");
  extract = await import("./extract");
  const [user] = await db.insert(users).values({ email: "a@example.com" }).returning();
  [{ id: org }] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  await db.insert(members).values({ orgId: org, userId: user.id, role: "admin" });
  session = await encode({ token: { sub: user.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
});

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

function xlsxBytes(rows: (string | number)[][], merges: string[] = []): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  if (merges.length) ws["!merges"] = merges.map((m) => XLSX.utils.decode_range(m));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "报价");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}

const xlsxPages = async (rows: (string | number)[][], merges: string[] = []) =>
  (await extractContent(xlsxBytes(rows, merges), "报价单.xlsx")).pages;

const csvPages = async (text: string) =>
  (await extractContent(new TextEncoder().encode(text), "报价单.csv")).pages;

async function upload(pages: PageText[], kind: "xlsx" | "csv" = "xlsx") {
  const [{ id }] = await db.insert(knowledgeFiles).values({ orgId: org, name: `报价单.${kind}`, kind, pages, pageCount: pages.length }).returning();
  await extract.extractCardsForFile((await extract.takeFile(org, id, "first"))!);
  return id;
}

const cardsOf = (id: string) => db.select().from(productCards).where(eq(productCards.fileId, id));
const fileOf = async (id: string) => (await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.id, id)))[0];
const said = async (id: string, lang: "zh" | "en" = "zh") => { const { error } = await fileOf(id); return error ? sentence(lang, error) : ""; };

test("Excel vertical merges are carried from readSheets and inherit the model without overwriting sibling rows", async () => {
  const data = xlsxBytes([
    ["2026 报价单"],
    [],
    ["型号", "品名", "规格", "价格"],
    ["K-200", "封边机", "标准版", 1180],
    ["", "封边机", "加强版", 1380],
    ["", "封边机", "豪华版", 1580],
    ["K-300", "重型封边机", "标准版", 2360],
  ], ["A1:D1", "A4:A6"]);

  const [sheet] = readSheets(data);
  assert.ok(sheet.merges?.includes("A4:A6"), "readSheets carries merge ranges");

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
  const pages = await xlsxPages([
    ["型号", "品名", "规格", "价格"],
    ["K-200", "封边机", "标准版", 1180],
    ["", "封边机", "加强版", 1380],
    ["", "封边机", "豪华版", 1580],
  ]);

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
  const id = await upload(await csvPages("型号,品名,价格\nK-200,封边机,1180\n,重型封边机,2360\n,精密切割锯,1900\n"), "csv");
  const cards = await cardsOf(id);
  assert.equal(cards.length, 1);
  assert.match(await said(id, "zh"), /2 行没有型号/);
  assert.match(await said(id, "en"), /2/);
});

test("total rows, note rows, section headings, sub-headers and blank rows never trigger a false-positive notice", async () => {
  const pages = await xlsxPages([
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
  // Only internal column notice, zero missed-model notice
  assert.equal((await fileOf(id)).error?.code, "cards.skipped");
});

test("when both internal columns and empty-model rows exist, both notices are kept and addColumnBack still works", async () => {
  const COST = "2.83";
  const pages = await csvPages(`型号,品名,内部成本价(USD),售价(USD)\nVB-500,保温杯,${COST},4.35\n,大号保温杯,3.10,5.20\n`);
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

  // Adding the internal column back keeps the missing-model notice intact
  await act(actions.addColumnBack, { fileId: id, column: "内部成本价(USD)" });
  const afterCards = await cardsOf(id);
  assert.equal(afterCards.length, 1);
  assert.equal(afterCards[0].specs["内部成本价(USD)"]?.value, COST);
  assert.equal((await fileOf(id)).error?.code, "cards.noModel");
  assert.match(await said(id, "zh"), /1 行没有型号/);
});

test("re-extracting an old Excel file stored without merge metadata does not guess and surfaces the missed rows", async () => {
  const fresh = await xlsxPages([
    ["型号", "品名", "价格"],
    ["K-200", "封边机", 1180],
    ["", "封边机（高配）", 1380],
  ], ["A2:A3"]);
  // Simulate a file stored before merge metadata existed
  const oldPages: PageText[] = fresh.map(({ page, text, label }) => ({ page, text, label }));
  const id = await upload(oldPages, "xlsx");

  assert.equal((await cardsOf(id)).length, 1);
  assert.equal((await fileOf(id)).error?.code, "cards.noModel");
  assert.match(await said(id, "zh"), /1 行没有型号/);

  await act(actions.reextract, { fileId: id });
  assert.equal((await cardsOf(id)).length, 1);
  assert.equal((await fileOf(id)).error?.code, "cards.noModel");
});
