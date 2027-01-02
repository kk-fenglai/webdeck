// What a company keeps from its customers (its cost, its margin) in a spreadsheet attached to a project. The AI is not
// given it until someone who edits the project includes it. Runs the real chat routes and the connector
// (./test-turns).
import test from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import * as XLSX from "xlsx";
import { ask, call, GOOD, model, project, routes, turn, viewer, who } from "./test-turns";
import { rowsText } from "./db/test-db";
import { db } from "./db";
import { deckMessages, decks, deckSources, deckValues, generations, knowledgeFiles } from "./db/schema";
import { extractContent } from "./extract/text";
import { msg, sentence } from "./i18n/errors";
import { buildDeck } from "../../../packages/deck/src/markdown";
import type { DeckChart, DeckValue } from "../../../packages/deck/src/data";
import { sourceBody } from "./slides/source-text";
import { validateValues, type SourceFile } from "./slides/sources";

const COST = "2.83", PRICES = "型号,品名,内部成本价(USD),售价(USD),MOQ\nVB-500,保温杯,2.83,4.35,1000\nVB-600,保温杯,2.99,4.99,500\n";

async function sheetFile(text: string, name = "报价单.csv") {
  const { pages, sheets } = await extractContent(new TextEncoder().encode(text), name);
  const [row] = await db.insert(knowledgeFiles).values({ orgId: who().org.id, name, kind: "csv", pages, pageCount: pages.length, sheets, purpose: "report", uploadedBy: who().user.id }).returning();
  return row.id;
}
const choose = (id: string, fileId: string, include: boolean, as?: string) => ask(routes().choose, id, { fileId, include }, as);
const errorOf = async (fileId: string) => (await db.select({ error: knowledgeFiles.error }).from(knowledgeFiles).where(eq(knowledgeFiles.id, fileId)))[0].error;
/** Everything kept about a project's turns. */
const kept = async (deckId: string) => rowsText([await db.select().from(generations).where(eq(generations.deckId, deckId)), await db.select().from(deckMessages).where(eq(deckMessages.deckId, deckId)), await db.select().from(deckValues).where(eq(deckValues.deckId, deckId))]);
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

for (const kind of ["slides", "page"] as const) test(`connector, ${kind}: generate_page names the columns it left out, and takes them when asked`, async () => {
  const file = await sheetFile(PRICES);
  const run = async (more: object) => {
    const work: (() => Promise<void>)[] = [];
    model.sent = [];
    model.answer = GOOD[kind];
    const said = await call("generate_page", { user_agreed: true, instruction: "给客户做一份报价", kind, file_ids: [file], ...more }, (w) => { work.push(w); });
    for (const w of work) await w();
    return { said, prompt: model.sent.join("\n"), read: await call("read_page", { id: said.id }) };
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
  assert.ok([403, 404].includes((await choose(id, file, true, viewer())).status), "someone who cannot open the project");
  await db.update(decks).set({ visibility: "org" }).where(eq(decks.id, id));
  assert.equal((await choose(id, file, true, viewer())).status, 403, "a colleague who may only look at it");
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

// ---------- a cost the page already shows ----------
const at = (fileId: string, cell: string, sheet = "Sheet1") => ({ kind: "cell" as const, fileId, sheet, cell });
type Written = Pick<DeckValue, "key" | "value" | "source"> & { unit?: string };
const costChart = (...valueKeys: string[]) => ({ key: "ch", type: "table", title: "价格", categories: ["售价", "成本"], series: [{ name: "USD", valueKeys }] }) as DeckChart;
const slidesAnswer = (values: Written[], charts: DeckChart[], slides: string[], lang = "zh-CN") =>
  `<lang>zh-CN</lang>\n<data>${JSON.stringify({ values: values.map((v) => ({ label: v.key, ...v })), charts })}</data>\n${slides.map((x) => `<slide>\n${x}\n</slide>`).join("\n")}\n<reply-lang>${lang}</reply-lang>\n<reply>ok</reply>`;
const profit = (cost: string): Written => ({ key: "profit", value: 1.52, unit: "USD", source: { kind: "derived", op: "diff", of: ["price", cost] } });
const HEAD = "# 报价 {{v:price}}\n\n成本 {{v:cost}}", REST = "## 利润 {{v:profit}}\n\n{{chart:ch}}";

/** A project whose page shows the cost, the profit and a chart of both, and whose later turns no longer give the AI the cost. */
async function costOnPage() {
  const file = await sheetFile(PRICES), id = await project("slides", file);
  await choose(id, file, true);
  await turn("slides", id, { answer: slidesAnswer([{ key: "price", value: 4.35, unit: "USD", source: at(file, "D2") }, { key: "cost", value: 2.83, unit: "USD", source: at(file, "C2") }, profit("cost")], [costChart("price", "cost")], [HEAD, REST]) });
  await choose(id, file, false);
  return { id, file };
}
/** What a reader sees of the project now, and what the last reply says was changed or left out. */
async function shown(id: string) {
  const { loadDeckData } = await import("./slides/store");
  const [deck] = await db.select().from(decks).where(eq(decks.id, id));
  const data = await loadDeckData(id);
  const { html } = buildDeck(deck.markdown, { for: "studio", data, themeCss: () => "" });
  const replies = (await db.select().from(deckMessages).where(and(eq(deckMessages.deckId, id), eq(deckMessages.role, "assistant")))).sort((a, b) => +a.createdAt - +b.createdAt);
  return { text: html.slice(html.indexOf("<main"), html.indexOf("</main>")), notices: replies.at(-1)?.notices ?? [], values: Object.values(data.values).map((v) => [v.key, v.value]) };
}
/** The attached files as the model was sent them, without the page and its values, which hold the cost already. */
const attachedIn = (bodies: string[]) => bodies.flatMap((b) => (JSON.parse(b) as { messages: { content: string }[] }).messages.flatMap((m) => m.content.match(/<file id=[^]*?<\/file>/g) ?? [])).join("\n");

/** [what the AI does, the slide it changes, what it answers, what the page must still show] */
const RESENT: [name: string, slideIndex: number | null, answer: (file: string) => string, shows: string[]][] = [
  ["the whole deck, cost not sent again", null, () => slidesAnswer([], [], ["# 新报价 {{v:price}}\n\n成本 {{v:cost}}", REST]), ["2.83", "1.52"]],
  ["the whole deck, cost under its own name", null, (f) => slidesAnswer([{ key: "cost", value: 9.99, source: at(f, "C2") }], [], [HEAD, REST]), ["2.83", "1.52"]],
  ["one slide, cost under its own name", 0, (f) => slidesAnswer([{ key: "cost", value: 9.99, source: at(f, "C2") }], [], [HEAD]).replace("<slide>", '<slide replace="1">'), ["2.83", "1.52"]],
  ["the whole deck, a chart and a profit sent again under their own names", null, (f) => slidesAnswer([{ key: "cost", value: 2.83, source: at(f, "C2") }, profit("cost")], [costChart("price", "cost")], ["# 报价", REST]), ["2.83", "1.52"]],
  ["the whole deck, cost under a new name", null, (f) => slidesAnswer([{ key: "unit_cost", value: 9.99, unit: "EUR", source: at(f, "C2") }], [], ["# 报价 {{v:price}}\n\n成本 {{v:unit_cost}} USD"]), ["2.83 USD"]],
  ["one slide, cost under a new name", 0, (f) => slidesAnswer([{ key: "unit_cost", value: 9.99, source: at(f, "C2") }], [], ["# 报价 {{v:price}}\n\n成本 {{v:unit_cost}}"]).replace("<slide>", '<slide replace="1">'), ["2.83", "1.52"]],
  ["the whole deck, a chart with the new name", null, (f) => slidesAnswer([{ key: "unit_cost", value: 9.99, source: at(f, "C2") }], [costChart("price", "unit_cost")], ["# 报价", "{{chart:ch}}"]), ["2.83"]],
  ["one slide, a chart with the new name", 1, (f) => slidesAnswer([{ key: "unit_cost", value: 9.99, source: at(f, "C2") }], [costChart("price", "unit_cost")], ["{{chart:ch}}"]).replace("<slide>", '<slide replace="2">'), ["2.83"]],
  ["the whole deck, a profit worked out from the new name", null, (f) => slidesAnswer([{ key: "unit_cost", value: 2.83, source: at(f, "C2") }, profit("unit_cost")], [], ["# 利润 {{v:profit}}"]), ["1.52"]],
  ["one slide, a profit worked out from the new name", 1, (f) => slidesAnswer([{ key: "unit_cost", value: 2.83, source: at(f, "C2") }, profit("unit_cost")], [], ["## 利润 {{v:profit}}"]).replace("<slide>", '<slide replace="2">'), ["2.83", "1.52"]],
];
for (const [name, slideIndex, reply, shows] of RESENT) test(`a cost already on the page stays: ${name}`, async () => {
  const { id, file } = await costOnPage();
  await turn("slides", id, { answer: reply(file), slideIndex });
  const files = attachedIn(model.sent);
  assert.ok(files.includes("D2=4.35") && !files.includes(COST) && !files.includes("2.99"), "the attached file brought the cost to the AI");
  const now = await shown(id);
  for (const s of shows) assert.ok(now.text.includes(s), `${s} is gone: ${now.text}`);
  assert.doesNotMatch(now.text, /缺少数据|9\.99|EUR/);
  assert.deepEqual(now.notices, []);
});

for (const key of ["cost", "unit_cost"]) test(`a cost changed by hand stays as changed when the AI sends its cell again as ${key}`, async () => {
  const { id, file } = await costOnPage();
  const [{ data }] = await db.select().from(deckValues).where(and(eq(deckValues.deckId, id), eq(deckValues.key, "cost")));
  await db.update(deckValues).set({ data: { ...data, value: 3.17, edited: { by: who().user.id, at: "2026-12-01T00:00:00Z", original: 2.83 } } }).where(and(eq(deckValues.deckId, id), eq(deckValues.key, "cost")));
  await turn("slides", id, { answer: slidesAnswer([{ key, value: 2.83, source: at(file, "C2") }], [], [`# 报价\n\n成本 {{v:${key}}}`]) });
  const now = await shown(id);
  assert.match(now.text, /3\.17/);
  assert.doesNotMatch(now.text, /缺少数据|2\.83/);
  assert.deepEqual(now.notices, []);
});

test("a cost kept under a new name goes with its file: once that is removed, no AI is given it, also from an earlier version made current again, and it is not kept again", async () => {
  const { id, file } = await costOnPage();
  const resend = (key: string) => ({ answer: slidesAnswer([{ key, value: 9.99, source: at(file, "C2") }], [], [`# 报价 {{v:${key}}}`]) });
  await turn("slides", id, resend("unit_cost"));
  assert.ok((await turn("slides", id, resend("unit_cost"))).prompt.includes(COST), "the test can see it while the file is attached");
  assert.equal((await ask(routes().remove, id, { fileId: file, deletes: true })).status, 200);
  /** Two turns: the AI cites the cell again in the first, and the second would be given what that kept. */
  const notGiven = async (key: string) => {
    for (const how of [resend(key), undefined]) {
      const { prompt } = await turn("slides", id, how);
      assert.ok(!prompt.includes(COST) && !prompt.includes(file), "the removed file's cost was sent");
      const now = await shown(id);
      assert.ok(!now.values.some(([k]) => k === key), "it was kept under a new name");
      if (how) assert.deepEqual(now.notices, [`「${key}」没有采用：来源文件不存在`]);
    }
  };
  await notGiven("third_name");
  const { restoreVersion } = await import("./slides/store");
  const { markOf } = await import("./slides/draft");
  assert.ok(await restoreVersion(id, who().org, who().user.id, 1, markOf((await db.select().from(decks).where(eq(decks.id, id)))[0].markdown)));
  assert.ok((await shown(id)).text.includes(COST), "the cost is back on the slides");
  await notGiven("fourth_name");
});

const NOT_GIVEN = { "zh-CN": "「unit_cost」没有采用：这一列像内部信息，没有交给 AI。需要的话点「带上」。", en: "“unit_cost” was left out: this column looks internal, so it was not given to the AI. If you need it, click “Include”." };
for (const lang of ["zh-CN", "en"] as const) test(`a cost the page never had is not adopted, and the notice says why, ${lang}`, async () => {
  const { id, file } = await costOnPage();
  // C3 is the cost of the other product: neither the page nor its values have it
  await turn("slides", id, { answer: slidesAnswer([{ key: "unit_cost", value: 2.99, source: at(file, "C3") }], [], ["# 报价 {{v:unit_cost}}"], lang) });
  const now = await shown(id);
  assert.match(now.text, /缺少数据|Missing/i);
  assert.deepEqual(now.notices, [NOT_GIVEN[lang]]);
  assert.ok(!JSON.stringify(now).includes("2.99"));
});

test("a cell that is not in the file keeps its own notice", async () => {
  const { id, file } = await costOnPage();
  await turn("slides", id, { answer: slidesAnswer([{ key: "unit_cost", value: 5, source: at(file, "Z9") }], [], [HEAD]) });
  assert.deepEqual((await shown(id)).notices, ["「unit_cost」没有采用：工作表 Sheet1 没有单元格 Z9"]);
});

test("the cost of one file or sheet does not stand for the same cell of another", async () => {
  const sheet = (cost: number): Cells => [["型号", "内部成本价", "售价"], ["VB-500", cost, 4.35]];
  const two = book({ 九月: sheet(2.83), 十月: sheet(2.71) });
  const store = async (f: SourceFile) => (await db.insert(knowledgeFiles).values({ orgId: who().org.id, name: "报价.xlsx", kind: "xlsx", pages: f.pages, pageCount: f.pages.length, sheets: f.sheets, purpose: "report", uploadedBy: who().user.id }).returning())[0].id;
  const [first, second] = [await store(two), await store(book({ 九月: sheet(2.65) }))];
  const id = await project("slides", first, second);
  await db.insert(deckValues).values({ deckId: id, key: "cost", data: { key: "cost", label: "成本", value: 2.83, source: at(first, "B2", "九月"), edited: null } });
  await turn("slides", id, { answer: slidesAnswer([
    { key: "same", value: 1, source: at(first, "B2", "九月") }, { key: "other_sheet", value: 1, source: at(first, "B2", "十月") }, { key: "other_file", value: 1, source: at(second, "B2", "九月") },
  ], [], ["# {{v:same}} {{v:other_sheet}} {{v:other_file}}"]) });
  const now = await shown(id);
  assert.deepEqual(now.values, [["same", 2.83]]);
  assert.equal(now.notices.length, 2);
  assert.doesNotMatch(JSON.stringify(now), /2\.71|2\.65/);
});

for (const kind of ["slides", "page"] as const) test(`${kind}: beside the columns left out, the AI is told to keep what the page already has`, async () => {
  const { prompt } = await turn(kind, await project(kind, await sheetFile(PRICES)));
  assert.match(prompt, /Left out on purpose[^\n]*What the page already has stays, unless the instruction asks to remove it/);
});

test("connector: a cost the AI cited unseen is not in the page, and Claude is told of its own parameter, not of a button", async () => {
  const file = await sheetFile(PRICES), work: (() => Promise<void>)[] = [];
  model.answer = slidesAnswer([{ key: "unit_cost", value: 9.99, source: at(file, "C2") }], [], ["# 报价 {{v:unit_cost}}"]);
  const said = await call("generate_page", { user_agreed: true, instruction: "给客户做一份报价", kind: "slides", file_ids: [file] }, (w) => { work.push(w); });
  for (const w of work) await w();
  const read = await call("read_page", { id: said.id });
  assert.deepEqual(read.values, []);
  assert.match(said.left_out_note, /include_internal_columns true/);
  assert.doesNotMatch(JSON.stringify([said, read]), /带上|“Include”/);
});

test("a customer's price list is sent whole: CIF, CFR, freight and commission in the price, moulds and samples", () => {
  const headers = ["型号", "CIF Price (Cost, Insurance & Freight)", "CFR (Cost and Freight) Hamburg", "成本加运费价(CFR)", "含运费单价", "含佣金报价(CIFC3)", "FOB Price (incl. 3% commission)", "模具成本", "Sample Cost", "内部尺寸(mm)", "备注"];
  const values = headers.map((_, i) => (i ? i + 0.25 : "VB-500"));
  const f = book({ 报价: [headers, values, values] });
  assert.deepEqual(sentOf(f, ...values), values);
  assert.doesNotMatch(sourceBody(f), /Left out/);
});

// A sheet with its names on the left: an internal name keeps everything up to the next name.
const LINES: [name: string, rows: (string | number | null)[][], hidden: (string | number)[], shown: (string | number)[]][] = [
  ["a word, a dash, a unit, a currency, an error or nothing before the figures", [["项目", "A款", "B款", "C款"], ["售价", 4.35, 4.5, 4.6], ["成本", "待定", 2.83, 2.95], ["采购价", "-", 2.11, 2.12], ["底价", "元/个", 3.11, 3.12], ["进价", "USD", 2.21, 2.22], ["毛利", "#N/A", 1.52, 1.53], ["佣金", null, 0.31, 0.32], ["数量", 500, 600, 700]],
    ["待定", 2.83, 2.95, "-", 2.11, 2.12, "元/个", 3.11, 3.12, "USD", 2.21, 2.22, "#N/A", 1.52, 1.53, 0.31, 0.32], ["A款", 4.35, 4.5, 4.6, 500, 600, 700]],
  ["words between and after the figures", [["售价", 4.35, 4.5, 4.6], ["成本", 2.83, "待定", 2.95, "不含税"]], [2.83, "待定", 2.95, "不含税"], [4.35, 4.5, 4.6]],
  ["a figure inside a text", [["售价", 4.35], ["成本", "约 3 元"], ["数量", 500]], ["约 3 元"], [4.35, 500]],
  ["a price before the cost", [["售价", 4.35, "成本", "-", 2.83]], ["-", 2.83], [4.35]],
  ["a price and a quantity after the cost", [["成本", "-", 2.83, "售价", 4.35, "数量", 500]], ["-", 2.83], [4.35, 500]],
  ["two internal names in one line", [["型号", "K-200", "成本", "-", 2.83, "毛利", "约", 1.52, "数量", 500]], ["-", 2.83, "约", 1.52], ["K-200", 500]],
  ["blocks side by side", [["型号", "K-200", "内部成本", 2.83], ["售价", 4.35, "毛利", "约", 1.52], ["数量", 500, "佣金", "-", 0.31]], [2.83, "约", 1.52, "-", 0.31], ["K-200", 4.35, 500]],
  ["blocks side by side, over a name of its own kind", [["型号", "K-200", "成本", "-", 2.83], ["数量", 500, "开模费", 300]], ["-", 2.83], ["K-200", 500, 300]],
  ["names that carry a year, a month or a quantity", [["售价", 4.35], ["2026年成本", 2.83], ["9月成本", 2.95], ["100件成本", 2.71], ["2026 cost", 2.61]], [2.83, 2.95, 2.71, 2.61], [4.35]],
  ["a name and its figure in one cell", [["售价", 4.35], ["成本 2.83", "含税"], ["成本：2.95"], ["2.71 成本"]], ["成本 2.83", "成本：2.95", "2.71 成本"], [4.35]],
  ["a trade term right beside the name says which cost it is", [["售价", 4.35], ["成本", "EXW", 2.83], ["采购价", "FOB", "-", 2.71], ["底价", "CIF Hamburg", 2.95]], ["EXW", 2.83, "FOB", 2.71, "CIF Hamburg", 2.95], [4.35]],
  ["a trade term after anything else is the next name", [["成本", 2.71, "EXW", 4.35], ["底价", "约 3 元", "FOB", 4.45], ["进价", 2.61, "CIF", 4.55]], [2.71, "约 3 元", 2.61], ["EXW", 4.35, "FOB", 4.45, "CIF", 4.55]],
  ["a trade term after an empty cell is the next name", [["成本", null, "EXW", 4.35], ["底价", 2.71, null, null]], [2.71], ["EXW", 4.35]],
  ["any other name right beside an internal one is the next name", [["成本", "售价", 4.35], ["底价", "数量", 500]], [], [4.35, 500]],
  ["blocks side by side, each with its currency", [["售价", "USD", 4.35, "成本", "USD", 2.83], ["数量", 500, "pcs", "毛利", "USD", 1.52]], [2.83, 1.52], [4.35, 500]],
  ["a price, and a cost inside a text, over a quantity", [["型号", "K-200", "成本", "约 3 元"], ["数量", 500]], ["约 3 元"], ["K-200", 500]],
  ["a line whose neighbours have names of their own kind", [["开模费", 300, 310], ["成本", "-", 2.83], ["打样", 80, 90]], ["-", 2.83], [300, 310, 80, 90]],
];
for (const [name, rows, hidden, shown] of LINES) test(`left out of a line: ${name}`, () => {
  const file = book({ 核算: rows });
  assert.deepEqual(sentOf(file, ...hidden, ...shown), shown);
  if (hidden.length) assert.match(sourceBody(file), /^Left out on purpose/);
});

test("names on top: a year, a month or a quantity in an internal name does not hide the name, and a figure with its unit is none", () => {
  for (const name of ["2026年成本", "2026成本", "9月成本", "2025年毛利", "100件成本", "2026 cost"]) {
    const file = book({ 报价: [["型号", name, "售价"], ["VB-500", 2.83, 4.35], ["VB-600", 2.99, 4.99]] });
    assert.deepEqual(sentOf(file, name, 2.83, 2.99, 4.35, 4.99), [4.35, 4.99], name);
    assert.ok(sourceBody(file).includes(name), name);
  }
  for (const name of ["2.83元/个", "100件", "2026年", "9月"]) {
    const file = book({ 报价: [["型号", name, "售价"], ["VB-500", 2.83, 4.35]] });
    assert.deepEqual(sentOf(file, name, 2.83, 4.35), [name, 2.83, 4.35], name);
    assert.doesNotMatch(sourceBody(file), /Left out/);
  }
});

test("an internal name on the left keeps the figure behind an error value, read from a workbook", async () => {
  const ws = XLSX.utils.aoa_to_sheet([["型号", "K-200"], ["内部成本", null, 2.83, "售价", 4.35], ["材质", "304"]]);
  ws.B2 = { t: "e", v: 42 };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "核算");
  const { pages, sheets } = await extractContent(new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer), "a.xlsx");
  assert.equal(sheets?.[0].cells.B2.v, "#N/A");
  assert.deepEqual(sentOf({ id: "f", name: "a.xlsx", kind: "xlsx", pages, sheets }, "#N/A", 2.83, "K-200", 4.35, "304"), ["K-200", 4.35, "304"]);
});

test("names on top: the header row and the other columns are sent as they are", () => {
  const sent = (rows: (string | number | null)[][], ...shown: (string | number)[]) => assert.deepEqual(sentOf(book({ 报价: rows }), ...shown), shown);
  sent([["型号", "成本", "品质", "100pcs", "2025年销量"], ["VB-500", null, "A级", 4.35, 900], ["VB-600", 2.83, "B级", 4.5, 800]], "品质", "100pcs", "2025年销量", "A级", 4.35, 900, "B级", 4.5, 800);
  sent([["款式", "成本", "品质", "100pcs"], ["A1", "待定", "A级", 4.35], ["A2", 2.83, "B级", 4.5]], "品质", "100pcs", "A级", 4.35, "B级", 4.5);
  sent([["型号", "成本", "品质", "100pcs"], ["VB-500", "待定", "A级", 4.35], ["VB-600", "见附件", "B级", 4.5]], "品质", "100pcs", "A级", 4.35, "B级", 4.5);
  sent([["型号", "成本", "品质", "100pcs"], ["VB-500", null, "A级", 4.35]], "品质", "100pcs", "A级", 4.35);
  sent([["型号", "成本", "品质", "100pcs"], ["VB-500", "EXW", "A级", 4.35], ["VB-600", "USD", "B级", 4.5]], "品质", "100pcs", "A级", 4.35, "B级", 4.5);
  sent([["型号", "成本", "备注", "2025年销量"], ["VB-500", "待定", "热销", 900]], "备注", "2025年销量", "热销", 900);
});

test("an internal name with nothing but words beside it holds no figure: the line is sent", () => {
  const file = book({ 核算: [["售价", 4.35], ["成本", "见附件"]] });
  assert.deepEqual(sentOf(file, 4.35, "见附件"), [4.35, "见附件"]);
  assert.doesNotMatch(sourceBody(file), /Left out/);
});

test("a quote from the text of a sheet cannot bring the cost back", () => {
  const f = HIDDEN[3][1];
  const quote = (page: number, q: string, value: number) => ({ key: "k", label: "k", value, source: { kind: "quote" as const, fileId: "f", page, quote: q }, edited: null });
  assert.equal(validateValues([quote(2, "B2=2.83", 2.83)], [f]).values.length, 0);
  assert.equal(validateValues([quote(1, "B2=4.35", 4.35)], [f]).values.length, 1);
});

test("a name never carries a figure into the prompt", () => {
  const said = (name: string) => sourceBody(book({ 报价: [["型号", name, "售价"], ["VB-500", 3, 4.35]] })).match(/^Left out on purpose[^\n]*/)![0];
  for (const [name, figure] of [["底价 2.83", "2.83"], ["底价 35", "35"], ["成本35元", "35"], ["底价USD35", "35"], ["35 底价", "35"], ["2.83 成本", "2.83"], ["2026年成本 35", "35"]]) assert.ok(!said(name).includes(figure), name);
  for (const name of ["2026年成本", "2026成本", "9月成本", "100件成本", "成本(9月)", "Q3 成本", "成本 2026年", "成本 100pcs"]) assert.ok(said(name).includes(name), name);
});

test("a document has no columns: every system prompt asks to leave out what it marks as internal", async () => {
  const slides = await import("./ai/slides"), page = await import("./ai/page");
  for (const prompt of [slides.PAGE_SYSTEM, slides.REPORT_SYSTEM, page.DRAFT_SYSTEM, page.EDIT_SYSTEM, page.REWRITE_SYSTEM]) assert.match(prompt, /marks as internal, confidential or not to be shared[^\n]*unless the instruction asks/);
});

test("a time that reads like the cost is not taken for a cost that was kept, and a kept cost is found in every table", async () => {
  const time = new Date("2026-12-01T00:00:12.832Z");
  assert.ok(JSON.stringify(time).includes(COST));
  const file = await sheetFile(PRICES);
  const leaks: Record<string, (id: string) => Promise<unknown>> = {
    "a run": (id) => db.update(generations).set({ input: { cost: 2.83 } }).where(eq(generations.deckId, id)),
    "a message": (id) => db.update(deckMessages).set({ content: `成本 ${COST}` }).where(eq(deckMessages.deckId, id)),
    "a value": (id) => db.insert(deckValues).values({ deckId: id, key: "cost", data: { key: "cost", label: "成本", value: 2.83, source: at(file, "C2"), edited: null } }),
  };
  for (const [where, leak] of Object.entries(leaks)) {
    const id = await project("slides", file);
    await turn("slides", id);
    await db.update(generations).set({ createdAt: time }).where(eq(generations.deckId, id));
    await db.update(deckMessages).set({ createdAt: time }).where(eq(deckMessages.deckId, id));
    assert.ok(!(await kept(id)).includes(COST), "the time was taken for the cost");
    await leak(id);
    assert.ok((await kept(id)).includes(COST), `the cost in ${where} was not found`);
  }
});
