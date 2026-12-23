// What a company keeps from its customers (its cost, its margin) in a spreadsheet attached to a project. The AI is not
// given it until someone who edits the project includes it. Runs the real chat routes and the connector on a real
// database; a server in this process plays the model and keeps what it was sent.
import "next/dist/server/node-environment-baseline";
import { migrated } from "./db/test-db";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import * as XLSX from "xlsx";
import { db } from "./db";
import { deckMessages, decks, deckSources, deckValues, generations, knowledgeFiles, members, orgs, users } from "./db/schema";
import { extractContent } from "./extract/text";
import { msg, sentence } from "./i18n/errors";
import { sourceBody } from "./slides/source-text";
import { validateValues, type SourceFile } from "./slides/sources";

const COST = "2.83", PRICES = "型号,品名,内部成本价(USD),售价(USD),MOQ\nVB-500,保温杯,2.83,4.35,1000\nVB-600,保温杯,2.99,4.99,500\n";

/** What the model answers a streamed call with, and everything it was sent. */
let answer = "";
let sent: string[] = [];
const model = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; }).on("end", () => {
    sent.push(body);
    const base = { id: "1", created: 0, model: "test" };
    if (!JSON.parse(body).stream) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", refusal: null, content: JSON.stringify({ mode: "rewrite", edits: [], replyLang: "", reply: "" }) } }] }));
      return;
    }
    res.setHeader("content-type", "text/event-stream");
    res.end(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: answer }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
});

type Route = (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
type Routes = { slides: Route; page: Route; choose: Route };
let routes: Routes;
let connector: typeof import("./connector/protocol");
let who: { org: typeof orgs.$inferSelect; user: typeof users.$inferSelect & { email: string }; member: typeof members.$inferSelect; tokenId: string };
let viewer: string;
before(async () => {
  await migrated();
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { AUTH_SECRET: "only-for-this-test", OPENAI_API_KEY: "fake-key", OPENAI_BASE_URL: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1` });
  delete process.env.AUTH_URL;
  delete process.env.WEBDECK_AI_MOCK;
  const files = await import("../app/api/slides/[id]/files/route") as unknown as { PATCH: Route };
  routes = { slides: (await import("../app/api/slides/[id]/chat/route")).POST, page: (await import("../app/api/pages/[id]/chat/route")).POST, choose: files.PATCH };
  connector = await import("./connector/protocol");
  const [user, other] = await db.insert(users).values([{ email: "a@example.com" }, { email: "b@example.com" }]).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  const [member] = await db.insert(members).values([{ orgId: org.id, userId: user.id, role: "admin" }, { orgId: org.id, userId: other.id, role: "rep" }]).returning();
  who = { org, user: { ...user, email: "a@example.com" }, member, tokenId: "t" };
  viewer = other.id;
});
after(() => { model.close(); model.closeAllConnections(); });

/** A signed-in request to a project's route, read to its end. */
async function ask(route: Route, id: string, body: unknown, as = who.user.id): Promise<{ status: number; text: string }> {
  const session = await encode({ token: { sub: as }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  const cookies = new ResponseCookies(new Headers());
  cookies.set("authjs.session-token", session);
  const headers = new Headers({ host: "localhost:3000", "x-forwarded-proto": "http", cookie: `authjs.session-token=${session}` });
  const request = { type: "request", phase: "action", headers, cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
  const later: unknown[] = [];
  const work = { route: "/api", page: "/api", incrementalCache: {}, afterContext: { after: (task: unknown) => { later.push(task); } } };
  const res = await workAsyncStorage.run(work as never, () => workUnitAsyncStorage.run(request as never, async () => {
    const r = await route(new NextRequest("http://localhost:3000/api", { method: "POST", headers, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    const text = await r.text();
    for (const task of later) await (typeof task === "function" ? task() : task);
    return { status: r.status, text };
  }));
  return res;
}

async function sheetFile(text: string, name = "报价单.csv") {
  const { pages, sheets } = await extractContent(new TextEncoder().encode(text), name);
  const [row] = await db.insert(knowledgeFiles).values({ orgId: who.org.id, name, kind: "csv", pages, pageCount: pages.length, sheets, purpose: "report", uploadedBy: who.user.id }).returning();
  return row.id;
}
async function project(kind: "slides" | "page", ...files: string[]) {
  const [deck] = await db.insert(decks).values({ orgId: who.org.id, ownerId: who.user.id, kind, title: "报价", lang: "zh-CN" }).returning();
  if (files.length) await db.insert(deckSources).values(files.map((fileId) => ({ deckId: deck.id, fileId })));
  return deck.id;
}
const GOOD = {
  slides: "<lang>zh-CN</lang>\n<data>{\"values\":[],\"charts\":[]}</data>\n<slide>\n# 保温杯报价\n</slide>\n<reply-lang>zh-CN</reply-lang>\n<reply>写好了</reply>",
  page: '<!DOCTYPE html><html lang="zh-CN"><head><title>报价</title></head><body><h1>保温杯报价</h1></body></html>\n<reply-lang>zh-CN</reply-lang>\n<reply>写好了</reply>',
};
/** One turn, and what the model was sent for it. */
async function turn(kind: "slides" | "page", id: string, how: { answer?: string; retryOf?: string } = {}) {
  sent = [];
  answer = how.answer ?? GOOD[kind];
  const { status, text } = await ask(routes[kind], id, { message: "给客户做一份报价", attachments: [], retryOf: how.retryOf ?? null });
  assert.equal(status, 200, text);
  assert.ok(sent.length, "the model was not called");
  return { prompt: sent.join("\n"), events: text };
}
const choose = (id: string, fileId: string, include: boolean, as?: string) => ask(routes.choose, id, { fileId, include }, as);
const errorOf = async (fileId: string) => (await db.select({ error: knowledgeFiles.error }).from(knowledgeFiles).where(eq(knowledgeFiles.id, fileId)))[0].error;
/** Everything kept about a project's turns. */
const kept = async (deckId: string) => JSON.stringify([await db.select().from(generations).where(eq(generations.deckId, deckId)), await db.select().from(deckMessages).where(eq(deckMessages.deckId, deckId)), await db.select().from(deckValues).where(eq(deckValues.deckId, deckId))]);
const LEFT_OUT = /Left out on purpose[^\n]*?内部成本价\(USD\)/;

for (const kind of ["slides", "page"] as const) {
  test(`${kind}: the cost of an attached price list is in no prompt, on the first turn, the next, and a retry; the prompt says it was left out`, async () => {
    const id = await project(kind, await sheetFile(PRICES));
    const failed = await turn(kind, id, { answer: "nothing usable" });
    const [message] = await db.select().from(deckMessages).where(and(eq(deckMessages.deckId, id), eq(deckMessages.role, "user")));
    const runs = [failed, await turn(kind, id, { retryOf: message.id }), await turn(kind, id)];
    for (const { prompt } of runs) {
      assert.ok(prompt.includes("D2=4.35") && prompt.includes("D3=4.99"), "the price keeps its address");
      assert.ok(!prompt.includes(COST) && !prompt.includes("2.99"), "the cost was sent");
      assert.match(prompt, LEFT_OUT);
    }
    assert.ok(!(await kept(id)).includes(COST));
  });

  test(`${kind}: once included, the cost is sent on every later turn, until it is left out again`, async () => {
    const id = await project(kind, await sheetFile(PRICES));
    const [{ fileId }] = await db.select().from(deckSources).where(eq(deckSources.deckId, id));
    const chosen = await choose(id, fileId, true);
    assert.deepEqual(JSON.parse(chosen.text), { internal: { columns: ["内部成本价(USD)"], included: true } });
    for (let i = 0; i < 2; i++) {
      const { prompt } = await turn(kind, id);
      assert.ok(prompt.includes(`C2=${COST}`));
      assert.doesNotMatch(prompt, LEFT_OUT);
    }
    await choose(id, fileId, false);
    assert.ok(!(await turn(kind, id)).prompt.includes(COST));
    assert.equal(await errorOf(fileId), null);
  });
}

const call = async (name: string, args: unknown, later: (work: () => Promise<void>) => void = () => {}) => {
  const r = await connector.answer({ id: 1, method: "tools/call", params: { name, arguments: args } }, who, later) as { result: { isError?: boolean; content: { text: string }[] } };
  assert.ok(!r.result.isError, r.result.content[0].text);
  return JSON.parse(r.result.content[0].text);
};
for (const kind of ["slides", "page"] as const) test(`connector, ${kind}: generate_page names the columns it left out, and takes them when asked`, async () => {
  const file = await sheetFile(PRICES);
  const run = async (more: object) => {
    const work: (() => Promise<void>)[] = [];
    sent = [];
    answer = GOOD[kind];
    const said = await call("generate_page", { instruction: "给客户做一份报价", kind, file_ids: [file], ...more }, (w) => { work.push(w); });
    for (const w of work) await w();
    return { said, prompt: sent.join("\n"), read: await call("read_page", { id: said.id }) };
  };
  const without = await run({});
  assert.ok(without.prompt.includes("D2=4.35") && !without.prompt.includes(COST), "the cost was sent");
  assert.match(without.prompt, LEFT_OUT);
  assert.deepEqual(without.said.left_out, [{ file_id: file, name: "报价单.csv", columns: ["内部成本价(USD)"] }]);
  const withIt = await run({ include_internal_columns: true });
  assert.ok(withIt.prompt.includes(COST));
  assert.equal(withIt.said.left_out, undefined);
  // the same file in two projects: neither has the other's choice, and neither shows the file as failed
  for (const [r, included] of [[without, false], [withIt, true]] as const) {
    const [source] = (await call("read_page", { id: r.said.id })).sources;
    assert.deepEqual(source, { id: file, name: "报价单.csv", read: true, internal_columns: ["内部成本价(USD)"], internal_columns_included: included });
    assert.equal(r.read.status, "ready");
    assert.ok(!JSON.stringify([r.said, source]).includes(COST));
  }
  assert.ok(!(await kept(without.said.id)).includes(COST));
});

test("two projects that change their choice for one file at once keep both", async () => {
  const file = await sheetFile(PRICES);
  const ids = await Promise.all([1, 2, 3].map(() => project("slides", file)));
  await Promise.all(ids.map((id) => choose(id, file, true)));
  await choose(ids[0], file, true);
  const error = await errorOf(file);
  assert.deepEqual(error?.code === "source.internalFor" && [...error.params.decks].sort(), [...ids].sort());
  assert.ok(!JSON.stringify(error).includes("成本"), "only the ids are kept");
  await choose(ids[1], file, false);
  assert.ok((await turn("slides", ids[0])).prompt.includes(COST));
  assert.ok(!(await turn("slides", ids[1])).prompt.includes(COST));
  assert.ok(!(await turn("slides", await project("slides", file))).prompt.includes(COST), "a new project starts without");
});

test("only who may edit the project can choose, only for its own files, and a real error is never overwritten", async () => {
  const file = await sheetFile(PRICES), other = await sheetFile(PRICES);
  const id = await project("slides", file);
  assert.ok([403, 404].includes((await choose(id, file, true, viewer)).status), "someone who cannot open the project");
  await db.update(decks).set({ visibility: "org" }).where(eq(decks.id, id));
  assert.equal((await choose(id, file, true, viewer)).status, 403, "a colleague who may only look at it");
  assert.equal((await choose(id, other, true)).status, 409);
  assert.deepEqual([await errorOf(file), await errorOf(other)], [null, null]);
  const broken = msg("read.failed", { reason: msg("file.unsupported", { ext: "xyz" }) });
  await db.update(knowledgeFiles).set({ status: "failed", error: broken }).where(eq(knowledgeFiles.id, file));
  for (const include of [true, false]) assert.equal((await choose(id, file, include)).status, 409);
  assert.deepEqual(await errorOf(file), broken);
  assert.equal((await call("read_page", { id })).sources[0].error, sentence("en", broken));
});

test("a project that moves elsewhere is back to leaving the columns out; the others keep their choice", async () => {
  const { forgetInternal } = await import("./slides/internal-choice");
  const file = await sheetFile(PRICES), [moved, stays] = [await project("slides", file), await project("slides", file)];
  for (const id of [moved, stays]) await choose(id, file, true);
  await forgetInternal(moved);
  assert.ok(!(await turn("slides", moved)).prompt.includes(COST));
  assert.ok((await turn("slides", stays)).prompt.includes(COST));
});

test("a value the model cites from a column it was not given is dropped, like any cell that is not there", async () => {
  const file = await sheetFile(PRICES), id = await project("slides", file);
  const value = (key: string, cell: string, value: number) => ({ key, label: key, value, source: { kind: "cell", fileId: file, sheet: "Sheet1", cell } });
  const { events } = await turn("slides", id, { answer: `<lang>zh-CN</lang>\n<data>${JSON.stringify({ values: [value("cost", "C2", 1), value("price", "D2", 4.35)], charts: [] })}</data>\n<slide>\n# 报价 {{v:price}} {{v:cost}}\n</slide>\n<reply-lang>zh-CN</reply-lang>\n<reply>好了</reply>` });
  assert.deepEqual((await db.select().from(deckValues).where(eq(deckValues.deckId, id))).map((v) => v.key), ["price"]);
  assert.ok(!events.includes(COST));
});

// ---------- which cells ----------
type Cells = (string | number | null)[][];
function book(sheets: Record<string, Cells>): SourceFile {
  const all = Object.entries(sheets).map(([name, rows]) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const cells = Object.fromEntries(Object.entries(ws).filter(([a]) => a[0] !== "!").map(([a, c]) => [a, { v: (c as XLSX.CellObject).v as string | number, t: (c as XLSX.CellObject).t as "n" | "s" }]));
    return { name, range: ws["!ref"] ?? "", truncated: false, cells };
  });
  return { id: "f", name: "a.xlsx", kind: "xlsx", pages: all.map((s, i) => ({ page: i + 1, text: Object.entries(s.cells).map(([a, c]) => `${a}=${c.v}`).join(" | ") })), sheets: all };
}
/** Whether each of these was sent. */
const sentOf = (f: SourceFile, ...marks: (string | number)[]) => { const body = sourceBody(f); return marks.filter((m) => new RegExp(`=${String(m).replace(/[.%]/g, "\\$&")}(?![\\d.])`).test(body)); };

const HIDDEN: [name: string, file: SourceFile, hidden: (string | number)[], shown: (string | number)[]][] = [
  ["no model column", book({ 月报: [["月份", "收入", "成本", "毛利"], ["9月", 515, 401, 114], ["10月", 530, 402, 128]] }), [401, 402, 114, 128], ["9月", 515, 530]],
  ["a merged header over two lines", book({ 报价: [["报价单（内部资料）"], ["产品信息", null, "内部（勿外传）", null, "客户报价", null], ["型号", "品名", "USD", "RMB", "USD", "材质"], ["VB-500", "保温杯", 2.83, 20.4, 4.35, "304"]] }), [2.83, 20.4], [4.35, "304", "保温杯"]],
  ["a header whose second line names the cost", book({ 报价: [["型号", "材质", "价格", null], [null, null, "内部成本", "售价"], ["VB-500", "304", 2.83, 4.35]] }), [2.83], [4.35, "304"]],
  ["the second of two sheets", book({ 客户: [["型号", "售价"], ["VB-500", 4.35]], 核算: [["型号", "采购价", "箱数"], ["VB-500", 2.83, 12]] }), [2.83], [4.35, 12]],
  ["a second table under the first", book({ 报价: [["型号", "售价", "MOQ"], ["VB-500", 4.35, 1000], [], ["型号", "成本价", "箱数"], ["VB-500", 2.83, 12]] }), [2.83], [4.35, 1000, 12]],
  ["a second table right under the first, where the cost column ends", book({ 报价: [["型号", "成本价", "箱数"], ["VB-500", 2.83, 12], ["型号", "售价", "MOQ"], ["VB-500", 4.35, 1000]] }), [2.83], [4.35, 1000, 12]],
  ["names on the left", book({ 核算: [["型号", "K-200"], ["内部成本", 2.83], ["售价", 4.35]] }), [2.83], ["K-200", 4.35]],
  ["names on the left, in two blocks", book({ 核算: [["型号", "K-200", "内部成本", 2.83], ["售价", 4.35, "毛利", 1.52]] }), [2.83, 1.52], ["K-200", 4.35]],
  ["a line of a monthly table", book({ 月报: [["项目", "9月", "10月"], ["收入", 515, 530], ["成本", 401, 402], ["费用", 33, 34]] }), [401, 402], [515, 530, 33, 34]],
  ["quantities as headers", book({ 报价: [["型号", "100pcs", "500pcs", "成本"], ["VB-500", 4.35, 4.1, 2.83]] }), [2.83], [4.35, 4.1]],
  ["a result worked out from the cost", book({ 报价: [["型号", "成本", "售价", "毛利率"], ["VB-500", 2.83, 4.35, 0.35]] }), [2.83, 0.35], [4.35]],
  ["a gap in the cost column", book({ 报价: [["型号", "成本", "售价"], ["VB-500", null, 4.35], ["VB-600", "待定", 4.99], ["VB-700", 2.83, 5.1]] }), [2.83, "待定"], [4.35, 4.99, 5.1]],
  ["a remark for colleagues", book({ 报价: [["型号", "备注（勿外传）", "售价"], ["VB-500", "可再让两个点", 4.35], ["VB-600", "老客户", 4.99]] }), ["可再让两个点", "老客户"], [4.35, 4.99]],
];
for (const [name, file, hidden, shown] of HIDDEN) test(`left out: ${name}`, () => {
  assert.deepEqual(sentOf(file, ...hidden, ...shown), shown);
  assert.match(sourceBody(file), /^Left out on purpose/);
  assert.doesNotMatch(sourceBody({ ...file, withInternal: true } as SourceFile), /Left out on purpose/);
  assert.deepEqual(sentOf({ ...file, withInternal: true } as SourceFile, ...hidden, ...shown), [...hidden, ...shown]);
});

test("a customer's price list is sent whole: CIF, CFR, freight and commission in the price, moulds and samples", () => {
  const headers = ["型号", "CIF Price (Cost, Insurance & Freight)", "CFR (Cost and Freight) Hamburg", "成本加运费价(CFR)", "含运费单价", "含佣金报价(CIFC3)", "FOB Price (incl. 3% commission)", "模具成本", "Sample Cost", "内部尺寸(mm)", "备注"];
  const values = headers.map((_, i) => (i ? i + 0.25 : "VB-500"));
  const f = book({ 报价: [headers, values, values] });
  assert.deepEqual(sentOf(f, ...values), values);
  assert.doesNotMatch(sourceBody(f), /Left out/);
});

test("a quote from the text of a sheet cannot bring the cost back", () => {
  const f = HIDDEN[3][1];
  const quote = (page: number, q: string, value: number) => ({ key: "k", label: "k", value, source: { kind: "quote" as const, fileId: "f", page, quote: q }, edited: null });
  assert.equal(validateValues([quote(2, "B2=2.83", 2.83)], [f]).values.length, 0);
  assert.equal(validateValues([quote(1, "B2=4.35", 4.35)], [f]).values.length, 1);
});

test("a name never carries a figure into the prompt", () => {
  assert.ok(!sourceBody(book({ 报价: [["型号", "底价 2.83", "售价"], ["VB-500", 3, 4.35]] })).includes(COST));
});

test("a document has no columns: every system prompt asks to leave out what it marks as internal", async () => {
  const slides = await import("./ai/slides"), page = await import("./ai/page");
  for (const prompt of [slides.PAGE_SYSTEM, slides.REPORT_SYSTEM, page.DRAFT_SYSTEM, page.EDIT_SYSTEM, page.REWRITE_SYSTEM]) assert.match(prompt, /marks as internal, confidential or not to be shared[^\n]*unless the instruction asks/);
});
