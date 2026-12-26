// A file attached to a project and then removed from it: from then on the AI is given nothing of it. Every place the AI
// reads from has a test here, on whole turns of the real routes and the connector (./test-turns). The removed file holds
// words and figures that stand nowhere else, and they are looked for in everything the model was sent.
import test from "node:test";
import assert from "node:assert/strict";
import { and, asc, eq } from "drizzle-orm";
import { ask, call, GOOD, model, project, routes, turn, viewer, who } from "./test-turns";
import { db } from "./db";
import { blobs, deckMessages, decks, deckSources, deckValues, generations, knowledgeFiles } from "./db/schema";
import { markOf } from "./slides/draft";
import { extractContent } from "./extract/text";

/** Of the removed file: its code word, its price, and the total worked out from that price. */
const SECRET = /紫色长颈鹿|8,?642\.75|8,?742\.75/;
const OTHERS = "型号,品名,售价(USD),备注\nYI-900,钛杯,8642.75,紫色长颈鹿\n", OURS = "项目,金额\n运费,100\n";
type Kind = "slides" | "page";
type File = Partial<typeof knowledgeFiles.$inferInsert>;

async function stored(name: string, more: File) {
  const key = `${who().org.id}/${crypto.randomUUID()}/${name}`;
  await db.insert(blobs).values({ key, data: "eA==", size: 1 });
  const [row] = await db.insert(knowledgeFiles).values({ orgId: who().org.id, name, kind: "csv", storageKey: key, purpose: "report", uploadedBy: who().user.id, ...more }).returning();
  return row.id;
}
async function sheet(text: string, name = "乙客户报价单.csv", more: File = {}) {
  const { pages, sheets } = await extractContent(new TextEncoder().encode(text), name);
  return stored(name, { pages, pageCount: pages.length, sheets, ...more });
}
const paper = (name: string, kind: "pdf" | "image", text: string) => stored(name, { kind, pages: [{ page: 1, text }], pageCount: 1 });

/** One request to remove a file. `deletes`: what the person was told, that the file is deleted for good or that it is not. */
async function request(id: string, fileId: string, deletes?: unknown, as?: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const { status, text } = await ask(routes().remove, id, { fileId, deletes }, as);
  return { status, body: JSON.parse(text) };
}
/** What the cross beside a file does for a person who agrees to what they are told. */
async function remove(id: string, fileId: string, as?: string) {
  const first = await request(id, fileId, undefined, as);
  return typeof first.body.deletes === "boolean" ? request(id, fileId, first.body.deletes, as) : first;
}
const attached = async (deckId: string) => (await db.select().from(deckSources).where(eq(deckSources.deckId, deckId))).map((r) => r.fileId);
const stays = async (fileId: string) => {
  const [row] = await db.select({ key: knowledgeFiles.storageKey }).from(knowledgeFiles).where(eq(knowledgeFiles.id, fileId));
  return !!row && (await db.select({ key: blobs.key }).from(blobs).where(eq(blobs.key, row.key!))).length === 1;
};
const messages = (deckId: string) => db.select().from(deckMessages).where(eq(deckMessages.deckId, deckId)).orderBy(asc(deckMessages.createdAt));
const last = async (deckId: string) => (await db.select().from(deckMessages).where(and(eq(deckMessages.deckId, deckId), eq(deckMessages.role, "user"))).orderBy(asc(deckMessages.createdAt))).at(-1)!;

for (const kind of ["slides", "page"] as Kind[]) {
  test(`${kind}: a spreadsheet, a document and a picture that were removed are in no request, on the next turn, the one after, and a retry`, async () => {
    const files = [await sheet(OTHERS), await paper("乙客户合同.pdf", "pdf", "暗号紫色长颈鹿，单价 8,642.75"), await paper("乙客户.png", "image", "The picture shows 紫色长颈鹿 8642.75")];
    const id = await project(kind, ...files, await sheet(OURS, "运费.csv"));
    assert.match((await turn(kind, id, { answer: "nothing usable" })).prompt, SECRET, "the test can see it while it is attached");
    const failed = await last(id);
    for (const f of files) await remove(id, f);
    for (const how of [{ answer: "nothing usable" }, { retryOf: failed.id }, {}]) {
      const { prompt } = await turn(kind, id, how);
      assert.doesNotMatch(prompt, SECRET);
      for (const f of files) assert.ok(!prompt.includes(f), "its id was sent");
      assert.ok(prompt.includes("运费") && prompt.includes("100"), "the file that stays is still given");
    }
  });
}

const DATA = (theirs: string, ours: string, contract: string) => ({
  values: [
    { key: "unit_price", label: "紫色长颈鹿单价", value: 8642.75, source: { kind: "cell", fileId: theirs, sheet: "Sheet1", cell: "C2" } },
    { key: "clause", label: "合同单价", value: 8642.75, source: { kind: "quote", fileId: contract, page: 1, quote: "紫色长颈鹿，单价 8,642.75" } },
    { key: "freight", label: "运费", value: 100, unit: "美元", source: { kind: "cell", fileId: ours, sheet: "Sheet1", cell: "B2" } },
    { key: "total", label: "合计", value: 8742.75, source: { kind: "derived", op: "sum", of: ["unit_price", "freight"] } },
  ],
  charts: [
    { key: "compare", type: "bar", title: "紫色长颈鹿对比", categories: ["紫色长颈鹿"], series: [{ name: "乙", valueKeys: ["total"] }] },
    { key: "freight_chart", type: "bar", title: "运费图", categories: ["海运"], series: [{ name: "运费", valueKeys: ["freight"] }] },
  ],
});
/** Slides written from their file, their contract and ours, with a reply that quotes theirs. */
async function written() {
  const theirs = await sheet(OTHERS), contract = await paper("乙客户合同.pdf", "pdf", "暗号紫色长颈鹿，单价 8,642.75"), ours = await sheet(OURS, "运费.csv");
  const id = await project("slides", theirs, contract, ours);
  const slides = ["# 报价 {{v:unit_price}}", "# 合计 {{v:total}}", "# 对比\n\n{{chart:compare}}", "# 运费 {{v:freight}}\n\n{{chart:freight_chart}}", "# 条款 {{v:clause}}"];
  await turn("slides", id, { answer: `<lang>zh-CN</lang>\n<data>${JSON.stringify(DATA(theirs, ours, contract))}</data>\n${slides.map((s) => `<slide>\n${s}\n</slide>`).join("\n")}\n<reply-lang>zh-CN</reply-lang>\n<reply>单价取自乙客户报价单：8,642.75，备注紫色长颈鹿</reply>` });
  assert.equal((await db.select().from(deckValues).where(eq(deckValues.deckId, id))).length, 4, "all four figures were kept");
  return { id, theirs, contract, ours };
}

test("figures, formulas, charts and earlier replies that came from it are not given again; the slides keep them, and the person is told where", async () => {
  const { id, theirs, contract } = await written();
  assert.match((await turn("slides", id, { slideIndex: 3 })).prompt, SECRET, "the test can see them while it is attached");
  const told = await remove(id, theirs);
  await remove(id, contract);
  for (const how of [{ slideIndex: 3 }, { slideIndex: 0 }, {}]) {
    const { prompt } = await turn("slides", id, how);
    assert.doesNotMatch(prompt, SECRET);
    assert.ok(!prompt.includes(theirs) && !prompt.includes(contract));
    assert.ok(prompt.includes("运费图") && prompt.includes("海运"), "what came from the other file is still given");
  }
  assert.deepEqual(told, { status: 200, body: { written: true, pages: [1, 2, 3], values: ["紫色长颈鹿单价", "合计"], deleted: true } });
});

test("what is written stays: removing changes neither the slides nor their figures", async () => {
  const { id, theirs, contract } = await written();
  const all = async () => [(await db.select({ markdown: decks.markdown }).from(decks).where(eq(decks.id, id)))[0].markdown, await db.select().from(deckValues).where(eq(deckValues.deckId, id)).orderBy(deckValues.key), (await messages(id)).map((m) => m.content)];
  const before = await all();
  assert.equal((await remove(id, theirs)).status, 200);
  assert.equal((await remove(id, contract)).status, 200);
  assert.deepEqual(await all(), before);
});

test("an earlier version made current again does not bring its figures back to the AI", async () => {
  const { restoreVersion } = await import("./slides/store");
  const { id, theirs, contract } = await written();
  for (const f of [theirs, contract]) await remove(id, f);
  await turn("slides", id);
  assert.ok(await restoreVersion(id, who().org, who().user.id, 1, markOf((await db.select().from(decks).where(eq(decks.id, id)))[0].markdown)));
  assert.equal((await db.select().from(deckValues).where(eq(deckValues.deckId, id))).length, 4, "the figures are back on the slides");
  assert.doesNotMatch((await turn("slides", id, { slideIndex: 3 })).prompt, SECRET);
});

test("replies from before the file came stay in the conversation", async () => {
  const id = await project("slides");
  await turn("slides", id, { answer: GOOD.slides.replace("写好了", "先写了提纲") });
  const file = await sheet(OTHERS);
  await db.insert(deckSources).values({ deckId: id, fileId: file });
  await turn("slides", id, { answer: GOOD.slides.replace("写好了", "备注是紫色长颈鹿") });
  await remove(id, file);
  const { prompt } = await turn("slides", id);
  assert.ok(prompt.includes("先写了提纲"));
  assert.doesNotMatch(prompt, SECRET);
});

test("connector: read_page returns nothing of it", async () => {
  const { id, theirs, contract } = await written();
  assert.match(JSON.stringify(await call("read_page", { id })), SECRET, "the test can see it while it is attached");
  for (const f of [theirs, contract]) await remove(id, f);
  const read = await call("read_page", { id });
  assert.doesNotMatch(JSON.stringify(read), SECRET);
  assert.deepEqual(read.sources.map((s: { name: string }) => s.name), ["运费.csv"]);
  assert.equal(read.values.find((v: { key: string }) => v.key === "freight").value, 100);
  // Claude can still change the slides around the figures it is not shown
  await call("update_page", { id, revision: read.revision, slide: { number: 1, markdown: "# 新标题 {{v:unit_price}}" } });
});

for (const kind of ["slides", "page"] as Kind[]) test(`connector, ${kind}: a generation that was interrupted and starts again does not fetch the removed text and address again`, async () => {
  const url = "http://127.0.0.1:1/price", text = "暗号紫色长颈鹿，单价 8,642.75";
  const said = await call("generate_page", { user_agreed: true, instruction: "给客户做一份报价", kind, text, urls: [url] });
  // as the interrupted run left it: both kept, nothing written, nobody at work
  const files = [await stored("随请求提供的文字.txt", { kind: "text", pages: [{ page: 1, text }] }), await stored("price", { kind: "url", sourceUrl: url, pages: [{ page: 1, text }] })];
  await db.insert(deckSources).values(files.map((fileId) => ({ deckId: said.id, fileId })));
  await db.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, said.id));
  for (const f of files) await remove(said.id, f);
  model.sent = [];
  model.answer = GOOD[kind];
  const work: (() => Promise<void>)[] = [];
  await call("read_page", { id: said.id }, (w) => { work.push(w); });
  assert.equal(work.length, 1, "it started again");
  await work[0]();
  assert.ok(model.sent.length);
  assert.doesNotMatch(model.sent.join("\n"), SECRET);
  assert.deepEqual(await attached(said.id), []);
});

test("connector: a failure that repeats the model's own words does not repeat them after the file is gone", async () => {
  const file = await sheet(OTHERS);
  const work: (() => Promise<void>)[] = [];
  model.answer = "<reply-lang>zh-CN</reply-lang>\n<reply>紫色长颈鹿 8,642.75 是给谁的？</reply>";
  const said = await call("generate_page", { user_agreed: true, instruction: "给客户做一份报价", file_ids: [file] }, (w) => { work.push(w); });
  for (const w of work) await w();
  assert.match(JSON.stringify(await call("read_page", { id: said.id })), SECRET, "the test can see it while it is attached");
  await remove(said.id, file);
  const read = await call("read_page", { id: said.id });
  assert.equal(read.status, "failed");
  assert.doesNotMatch(JSON.stringify(read), SECRET);
});

test("only who may edit the project can remove, and only from this project", async () => {
  const file = await sheet(OTHERS), elsewhere = await sheet(OTHERS);
  const id = await project("slides", file), other = await project("slides", elsewhere);
  assert.ok([403, 404].includes((await remove(id, file, viewer())).status), "someone who cannot open the project");
  await db.update(decks).set({ visibility: "org" }).where(eq(decks.id, id));
  assert.equal((await remove(id, file, viewer())).status, 403, "a colleague who may only look at it");
  await remove(id, elsewhere);
  assert.deepEqual([await attached(id), await attached(other), await stays(elsewhere)], [[file], [elsewhere], true]);
});

test("while the AI is writing the file stays, with the reason; removing it twice is no error", async () => {
  const file = await sheet(OTHERS), id = await project("page", file);
  await db.update(decks).set({ lockedBy: who().user.id, lockedUntil: new Date(Date.now() + 60_000) }).where(eq(decks.id, id));
  assert.deepEqual(await remove(id, file), { status: 409, body: { error: { code: "source.busy" } } });
  assert.deepEqual(await attached(id), [file]);
  await db.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, id));
  for (const deleted of [true, false]) assert.deepEqual(await remove(id, file), { status: 200, body: { written: false, pages: [], values: [], deleted } });
});

test("a turn sent at the same moment either has the file and keeps it, or does not have it", async () => {
  for (const kind of ["slides", "page"] as Kind[]) for (let i = 0; i < 6; i++) {
    const file = await sheet(OTHERS), id = await project(kind, file);
    const [{ prompt }, removed] = await Promise.all([turn(kind, id), new Promise((r) => setTimeout(r, i * 4)).then(() => remove(id, file))]);
    if (removed.status === 200) assert.ok((await attached(id)).length === 0 && !SECRET.test((await turn(kind, id)).prompt));
    else assert.deepEqual([removed.status, await attached(id)], [409, [file]]);
    // removed before the turn had the page: then the turn must not have read it earlier. A turn that ended first may have it.
    const [answer] = (await messages(id)).filter((m) => m.role === "assistant");
    if (removed.status === 200 && !answer.attachments.length) assert.doesNotMatch(prompt, SECRET);
  }
});

test("a message that still names a removed file is not sent without it: the answer says which file is gone", async () => {
  const file = await sheet(OTHERS), id = await project("slides", file);
  await remove(id, file);
  model.sent = [];
  const { status, text } = await ask(routes().slides, id, { message: "用上这个文件", attachments: [file] });
  assert.deepEqual([status, JSON.parse(text)], [409, { error: { code: "source.gone" }, gone: [file] }]);
  assert.deepEqual([model.sent.length, (await messages(id)).length], [0, 0]);
  assert.equal((await turn("slides", id)).events.includes("error"), false, "the project is not left locked");
});

test("an upload is deleted once no project uses it; other projects and the knowledge base keep theirs", async () => {
  const shared = await sheet("型号,内部成本价(USD),售价(USD)\nVB-500,2.83,4.35\n"), known = await sheet(OTHERS, "目录.csv", { purpose: "knowledge" });
  const [one, two] = [await project("slides", shared, known), await project("page", shared)];
  for (const id of [one, two]) await ask(routes().choose, id, { fileId: shared, include: true });
  for (const f of [shared, known]) assert.deepEqual(await remove(one, f).then((r) => [r.status, r.body.deleted]), [200, false]);
  assert.deepEqual([await stays(shared), await stays(known), await attached(one), await attached(two)], [true, true, [], [shared]]);
  assert.ok((await turn("page", two)).prompt.includes("2.83"), "the other project keeps its choice too");
  await db.insert(deckSources).values({ deckId: one, fileId: shared });
  assert.ok(!(await turn("slides", one)).prompt.includes("2.83"), "added again, its internal columns are left out");
  for (const id of [one, two]) await remove(id, shared);
  assert.deepEqual([await stays(shared), await stays(known)], [false, true]);
});

const asks = (deletes: boolean) => ({ status: 409, body: { deletes } });

test("nothing is removed before the person was told what becomes of the file; a request that does not say so is only answered", async () => {
  const mine = await sheet(OTHERS), shared = await sheet(OTHERS), known = await sheet(OTHERS, "目录.csv", { purpose: "knowledge" });
  const unread = await stored("扫描件.pdf", { kind: "pdf", status: "failed" });
  const id = await project("slides", mine, shared, known, unread), files = await attached(id);
  await project("page", shared);
  for (const told of [undefined, null, "true", 1]) for (const [file, deletes] of [[mine, true], [unread, true], [shared, false], [known, false]] as const) {
    assert.deepEqual(await request(id, file, told), asks(deletes));
    assert.deepEqual([await attached(id), await stays(file)], [files, true]);
  }
});

test("told the file is kept, and meanwhile the other project lets go of it: nothing changes until the person was told it is deleted", async () => {
  const file = await sheet(OTHERS), id = await project("slides", file), other = await project("page", file);
  assert.deepEqual(await request(id, file), asks(false));
  assert.equal((await remove(other, file)).body.deleted, false);
  assert.deepEqual(await request(id, file, false), asks(true));
  assert.deepEqual([await attached(id), await stays(file)], [[file], true]);
  assert.equal((await request(id, file, true)).body.deleted, true);
  assert.equal(await stays(file), false);
});

test("told the file is deleted, and meanwhile another project uses it: it is not deleted, and nothing changes until they agree again", async () => {
  const file = await sheet(OTHERS), id = await project("slides", file);
  assert.deepEqual(await request(id, file), asks(true));
  const other = await project("page", file);
  assert.deepEqual(await request(id, file, true), asks(false));
  assert.deepEqual([await attached(id), await attached(other), await stays(file)], [[file], [file], true]);
  assert.equal((await request(id, file, false)).body.deleted, false);
  assert.deepEqual([await attached(id), await attached(other), await stays(file)], [[], [file], true]);
});

test("a knowledge base file is never deleted, whatever the request says", async () => {
  const known = await sheet(OTHERS, "目录.csv", { purpose: "knowledge" }), id = await project("slides", known);
  assert.deepEqual(await request(id, known, true), asks(false));
  assert.equal((await request(id, known, false)).body.deleted, false);
  assert.deepEqual([await attached(id), await stays(known)], [[], true]);
});

test("two projects that both said it is kept, at once: the first goes through, the second is asked again", async () => {
  const file = await sheet(OTHERS), ids = [await project("slides", file), await project("page", file)];
  const answers = await Promise.all(ids.map((id) => request(id, file, false)));
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
  assert.deepEqual(answers.find((a) => a.status === 409), asks(true));
  assert.equal(await stays(file), true);
});

test("the log of an interrupted generation keeps the rest of its request", async () => {
  const said = await call("generate_page", { user_agreed: true, instruction: "给客户做一份报价", text: "交期 45 天", urls: ["http://127.0.0.1:1/a", "http://127.0.0.1:1/b"] });
  const file = await stored("a", { kind: "url", sourceUrl: "http://127.0.0.1:1/a" });
  await db.insert(deckSources).values({ deckId: said.id, fileId: file });
  await db.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, said.id));
  await remove(said.id, file);
  const [{ input }] = await db.select({ input: generations.input }).from(generations).where(eq(generations.deckId, said.id));
  assert.deepEqual([input.urls, input.text], [["http://127.0.0.1:1/b"], "交期 45 天"]);
});
