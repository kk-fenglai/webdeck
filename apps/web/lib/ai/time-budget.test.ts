// When the AI does not answer, the work stops while there is still time to say so: what was there before stays, what was
// finished is kept, the request is broken off, and nothing is left "in progress". A server in this process plays the AI.
// Minutes pass in milliseconds: AbortSignal.timeout notes what it was asked for and waits less.
import "../extract/test-reader";
import { call, GOOD, model, project, translates, who } from "../test-turns";
import { actAs, form, shown } from "../test-session";
import test, { after, afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { BlockList, type AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "../db";
import { decks, deckTranslations, generations, knowledgeFiles, productCards } from "../db/schema";
import { errorInUrl, msg, sentence, type Message } from "../i18n/errors";
import { stageOf } from "../knowledge/progress";

const SLOW = { zh: "AI 用的时间太长，已经停下，这次没有完成。请再试一次；如果一直这样，请减少内容后再试", en: "The AI took too long and was stopped, so this was not finished. Please try again, and if it keeps happening, try with less content." };
const LIMIT = 300_000; // what a request may take on the host
const SHORT = 400;

let asked: number[] = [];
let ahead = 0;
beforeEach(async () => {
  Object.assign(model, { refuse: null, stuck: () => undefined, brokenOff: 0, sent: [], answer: GOOD.slides });
  asked = [];
  ahead = 0;
  mock.method(console, "error", () => {});
  const real = AbortSignal.timeout.bind(AbortSignal), now = Date.now.bind(Date);
  mock.method(AbortSignal, "timeout", (ms: number) => { asked.push(ms); return real(Math.min(ms, SHORT)); });
  mock.method(Date, "now", () => now() + ahead);
  await db.delete(productCards);
  await db.delete(knowledgeFiles);
});
afterEach(() => mock.restoreAll());
// its own timer waits for the time these tests were ahead
after(() => (db as unknown as { $client: { close: () => Promise<void> } }).$client.close());

/** Fails a wait that would otherwise hold the whole run. */
const soon = <T>(p: Promise<T>) => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("still waiting after 4 seconds")), 4000); })]).finally(() => clearTimeout(timer));
};
const brokenOff = async (n: number) => { for (let i = 0; i < 40 && model.brokenOff < n; i++) await new Promise((r) => setTimeout(r, 10)); assert.equal(model.brokenOff, n, "requests broken off"); };
/** The limit leaves time to save and to answer, and is not needlessly short. */
const leavesRoom = (ms: number, spent = 0) => assert.ok(ms <= LIMIT - 15_000 - spent && ms >= LIMIT - 40_000 - spent, `${ms} ms after ${spent}`);

// ---------- translating ----------

const actions = () => import("../../app/(admin)/slides/actions");
const slides = async (...langs: string[]) => {
  const id = await project("slides");
  await db.update(decks).set({ markdown: "# 起订量\n" }).where(eq(decks.id, id));
  for (const lang of langs) await db.insert(deckTranslations).values({ deckId: id, lang, markdown: `# old ${lang}` });
  return id;
};
const run = async (action: "translateSlides" | "translateAllStaleSlides", id: string, lang = "de") => {
  const act = (await actions())[action];
  return (await soon(actAs(who().user.id, () => act(form({ id, lang }))))).to!.searchParams;
};
const kept = async (id: string) => Object.fromEntries((await db.select().from(deckTranslations).where(eq(deckTranslations.deckId, id))).map((t) => [t.lang, t.markdown.trim()]));
async function panel(id: string, query: URLSearchParams, lang: "zh" | "en") {
  const { TranslationsPanel } = await import("../../app/(studio)/slides/[id]/translations-panel");
  const [deck] = await db.select().from(decks).where(eq(decks.id, id));
  const translations = await db.select().from(deckTranslations).where(eq(deckTranslations.deckId, id)).orderBy(deckTranslations.lang);
  const { value } = await actAs(who().user.id, async () => shown(await TranslationsPanel({ deck, pub: null, translations, pages: [], liveMarkdown: null, msg: { done: query.get("done") ?? undefined, error: errorInUrl(query.get("error") ?? undefined) } })), { cookies: { lang } });
  return value!.join("\n");
}

for (const how of ["silent", "half", "busy"] as const) test(`a translation the AI does not finish (${how}) stops in time, says why and leaves the earlier one as it was`, async () => {
  const id = await slides("de");
  translates((t) => `Ü ${t}`);
  model.stuck = () => how;
  const query = await run("translateSlides", id);
  assert.deepEqual(errorInUrl(query.get("error")!), msg("translate.failed", { reason: { code: "ai.slow" } as Message }));
  assert.ok((await panel(id, query, "zh")).includes(`翻译失败：${SLOW.zh}`));
  assert.ok((await panel(id, query, "en")).includes(`Translation failed: ${SLOW.en}`));
  assert.deepEqual(await kept(id), { de: "# old de" });
  if (how !== "busy") await brokenOff(1);
  assert.equal(model.sent.length, 1);
  leavesRoom(asked[0]);
});

test("translating all: one limit for all languages, the finished ones are kept, and the page names the others", async () => {
  const id = await slides("de", "es", "fr");
  translates((t) => `Ü ${t}`);
  model.stuck = (n) => (n > 1 ? "silent" : undefined);
  const query = await run("translateAllStaleSlides", id);
  const now = await kept(id), done = Object.keys(now).filter((l) => now[l] === "# Ü 起订量");
  assert.equal(done.length, 1, JSON.stringify(now));
  const names: Record<string, string> = { de: "Deutsch", es: "Español", fr: "Français" };
  const left = Object.keys(now).filter((l) => !done.includes(l));
  for (const lang of left) assert.equal(now[lang], `# old ${lang}`);
  const [zh, en] = [await panel(id, query, "zh"), await panel(id, query, "en")];
  assert.ok(zh.includes(`没有全部翻译完：${SLOW.zh}`) && zh.includes(`${left.map((l) => names[l]).join("、")} 还是原来的译文。`), zh);
  assert.ok(en.includes(`Not everything was translated: ${SLOW.en}`) && en.includes(`Still the earlier translation: ${left.map((l) => names[l]).join(", ")}.`), en);
  assert.equal(asked.length, 1, "one limit");
  leavesRoom(asked[0]);
  await brokenOff(1);
});

test("translating all, when every answer comes: all are saved and nothing is said to be left", async () => {
  const id = await slides("de", "fr");
  translates((t) => `Ü ${t}`);
  const query = await run("translateAllStaleSlides", id);
  assert.equal(query.get("done"), "all");
  assert.deepEqual(await kept(id), { de: "# Ü 起订量", fr: "# Ü 起订量" });
  assert.ok(!/没有全部翻译完|还是原来的译文/.test(await panel(id, query, "zh")));
});

// ---------- product cards ----------

const CARD = { model: "K-200", name: "封边机", category: null, description: null, specs: [], priceRange: null, moq: null, certs: null, leadTime: null, packing: null };
const LONG = [{ page: 1, text: `K-200 ${"字".repeat(40_000)}` }, { page: 2, text: `K-300 ${"字".repeat(40_000)}` }];
const catalogue = async (row: Partial<typeof knowledgeFiles.$inferInsert> = {}) => {
  const [file] = await db.insert(knowledgeFiles).values({ orgId: who().org.id, name: "目录.pdf", kind: "pdf", pages: LONG, pageCount: 2, uploadedBy: who().user.id, ...row }).returning();
  return file.id;
};
const fileNow = async (id: string) => (await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.id, id)))[0];
const cardsOf = async (id: string) => (await db.select().from(productCards).where(eq(productCards.fileId, id))).map((c) => c.model);
const knowledge = () => import("../../app/(admin)/knowledge/actions");
const again = async (id: string) => { const { reextract } = await knowledge(); return soon(actAs(who().user.id, () => reextract(who().org.id, form({ fileId: id })))); };
/** What extracting does after the answer, which actAs leaves running when an action ends by going to another page. */
const settled = async (id: string) => { for (let i = 0; i < 300; i++) { const f = await fileNow(id); if (f.status !== "extracting" && f.status !== "uploaded") return f; await new Promise((r) => setTimeout(r, 10)); } return fileNow(id); };

test("cards of a file the AI does not finish: failed with the reason, the earlier cards stay, and it can be extracted again", async () => {
  model.plain = { cards: [CARD], skipped: [], notes: null };
  const id = await catalogue({ status: "ready", cardsExtracted: 1 });
  await db.insert(productCards).values({ orgId: who().org.id, fileId: id, model: "OLD-1", name: "旧卡片", specs: {}, sources: [] });
  model.stuck = (n) => (n > 1 ? "silent" : undefined);
  await again(id);
  const failed = await settled(id);
  assert.deepEqual([failed.status, failed.error?.code, stageOf(failed)], ["failed", "ai.slow", "failed"]);
  assert.deepEqual(await cardsOf(id), ["OLD-1"]);
  assert.equal(asked.length, 1, "one limit for all parts of the file");
  await brokenOff(1);
  const page = async (lang: string) => shown((await actAs(who().user.id, async () => (await import("../../app/(admin)/knowledge/page")).default({ searchParams: Promise.resolve({}) }), { cookies: { lang } })).value!).join("\n");
  const [zh, en] = [await page("zh"), await page("en")];
  assert.ok(zh.includes(SLOW.zh) && zh.includes("重新抽取") && !zh.includes("抽取中…"), zh);
  assert.ok(en.includes(SLOW.en) && en.includes("Re-extract"), en);

  model.stuck = () => undefined;
  await again(id);
  assert.equal((await settled(id)).status, "ready");
  assert.deepEqual(await cardsOf(id), ["K-200"]);
});

/** Time goes by just before the file is there, as when it takes long to read. The clock is behind until then, because `new Date()` cannot be set ahead with it. */
const slowToRead = (ms: number) => {
  const pgProto = Object.getPrototypeOf(Object.getPrototypeOf(db)) as { insert: (table: never) => unknown };
  const origInsert = pgProto.insert;
  ahead = -ms;
  mock.method(pgProto, "insert", function (this: unknown, table: never) { if (table === (knowledgeFiles as never)) ahead = 0; return origInsert.call(this, table); } as never);
};

test("the limit counts from the start of the request that brought the file, not from when its cards are begun", async () => {
  model.plain = { cards: [CARD], skipped: [], notes: null };
  slowToRead(100_000);
  const { putObject } = await import("../storage");
  const { newKey } = await import("../upload-ticket");
  const key = newKey(who().org.id, "目录.txt");
  await putObject(key, new TextEncoder().encode("K-200 封边机"), "text/plain");
  const { POST } = await import("../../app/api/knowledge/route");
  const { value } = await actAs(who().user.id, () => POST(new NextRequest(`http://localhost:3000/api/knowledge?space=${who().org.id}`, { method: "POST", body: JSON.stringify({ key }) })));
  const { fileId } = await value!.json() as { fileId: string };
  assert.equal((await settled(fileId)).status, "ready");
  leavesRoom(asked.at(-1)!, 100_000);
});

test("the same when the request brought a web page", async () => {
  model.plain = { cards: [CARD], skipped: [], notes: null };
  slowToRead(100_000);
  mock.method(BlockList.prototype, "check", () => false); // this machine plays the public site
  const site = createServer((_, res) => { res.setHeader("content-type", "text/html"); res.end("<title>K-200</title><p>K-200 封边机</p>"); });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  try {
    const { importUrl } = await knowledge();
    await soon(actAs(who().user.id, () => importUrl(who().org.id, form({ url: `http://127.0.0.1:${(site.address() as AddressInfo).port}/` }))));
    const [{ id }] = await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.kind, "url"));
    assert.equal((await settled(id)).status, "ready");
    leavesRoom(asked.at(-1)!, 100_000);
  } finally { site.close(); }
});

test("a file whose time was up before its cards were begun fails at once", async () => {
  const { extractCardsForFile, takeFile } = await import("./extract");
  const id = await catalogue();
  await soon(extractCardsForFile((await takeFile(who().org.id, id, "first"))!, Date.now() - LIMIT));
  assert.deepEqual([(await fileNow(id)).status, (await fileNow(id)).error?.code], ["failed", "ai.slow"]);
  assert.equal(model.sent.length, 0);
});

// ---------- the connector ----------

const generate = async (kind: "slides" | "page") => {
  const work: (() => Promise<void>)[] = [];
  const { id } = await call("generate_page", { user_agreed: true, instruction: "做一份报价", kind }, (w) => { work.push(w); });
  return { id: id as string, work: work[0] };
};
const TOO_LONG = sentence("en", msg("timeout"));

for (const kind of ["slides", "page"] as const) {
  test(`the connector's ${kind}: an AI that does not answer ends as failed, with the reason, and the project is free again`, async () => {
    model.stuck = () => "silent";
    const { id, work } = await generate(kind);
    ahead = 60_000;
    await soon(work());
    const { status, error } = await call("read_page", { id });
    assert.deepEqual([status, error], ["failed", TOO_LONG]);
    const reasons = (await db.select().from(generations).where(and(eq(generations.deckId, id), eq(generations.status, "failed")))).map((g) => g.error?.code);
    assert.deepEqual([...new Set(reasons)], ["timeout"], "every record of it gives the same reason");
    const [deck] = await db.select().from(decks).where(eq(decks.id, id));
    assert.deepEqual([deck.markdown, deck.lockedBy], ["", null]);
    leavesRoom(asked.at(-1)!, 60_000);
    await brokenOff(1);
  });
  test(`the connector's ${kind}: gathering the material took all the time`, async () => {
    const { id, work } = await generate(kind);
    ahead = LIMIT;
    await soon(work());
    const { status, error } = await call("read_page", { id });
    assert.deepEqual([status, error], ["failed", TOO_LONG]);
    assert.equal((await db.select().from(decks).where(eq(decks.id, id)))[0].lockedBy, null);
  });
}

test("the connector's slides: the time is up when the AI has just finished", async () => {
  const { id, work } = await generate("slides");
  const limit = new AbortController(), insert = db.insert.bind(db);
  mock.method(AbortSignal, "timeout", () => limit.signal);
  mock.method(db, "insert", ((table: never) => { if (table === (generations as never)) limit.abort(new DOMException("", "TimeoutError")); return insert(table); }) as never);
  await soon(work());
  const { status, error } = await call("read_page", { id });
  assert.deepEqual([status, error], ["failed", TOO_LONG]);
  assert.deepEqual((await db.select().from(generations).where(eq(generations.deckId, id)).orderBy(generations.createdAt)).filter((g) => (g.input as { turn?: string }).turn).map((g) => g.status), ["ok"], "the AI had finished");
  assert.equal((await db.select().from(decks).where(eq(decks.id, id)))[0].markdown, "");
});

test("the connector's slides are written as before when the AI answers", async () => {
  const { id, work } = await generate("slides");
  await soon(work());
  assert.match((await db.select().from(decks).where(eq(decks.id, id)))[0].markdown, /保温杯报价/);
  assert.equal((await db.select().from(generations).where(and(eq(generations.deckId, id), eq(generations.status, "failed")))).length, 0);
});

test("the pages and routes that do this work say how long they may take, and it is what the limits are made for", async () => {
  for (const file of ["(studio)/slides/[id]/page", "(admin)/knowledge/page", "api/knowledge/route", "api/mcp/route"]) {
    assert.equal(((await import(`../../app/${file}`)) as { maxDuration?: number }).maxDuration, LIMIT / 1000, file);
  }
});
