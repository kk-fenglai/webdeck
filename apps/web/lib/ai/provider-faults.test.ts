// The AI slow, refusing or breaking off, from the chat routes to what a reload finds: the real routes and the real calls
// against a provider in this process, on a real database and a clock the test moves.
import "next/dist/server/node-environment-baseline";
import { migrated } from "../db/test-db";
import { END, HELD, SILENT, SPENT, logged, play, provide, refuse, requests, stopClock, stream, testClock, type Answer } from "./fake-provider.test";
import test, { before, mock } from "node:test";
import assert from "node:assert/strict";
import { asc, eq, sql } from "drizzle-orm";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import { db } from "../db";
import { deckMessages, deckSources, deckValues, deckVersions, decks, generations, knowledgeFiles, members, orgs, users } from "../db/schema";
import { sentence, type Message } from "../i18n/errors";
import { startGeneration } from "../connector/generation";
import { readPage } from "../connector/pages";
import { createPageVersion, currentPageVersion } from "../publish";
import { loadDeckData } from "../slides/store";
import { reportSlides } from "../slides/turn";

process.env.AUTH_SECRET = "only-for-this-test";
delete process.env.AUTH_URL;

type Route = (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
let routes: Record<"slides" | "page", Route>;
let who: { org: typeof orgs.$inferSelect; user: typeof users.$inferSelect & { email: string }; member: typeof members.$inferSelect; tokenId: string };
let session: string;
before(async () => {
  await migrated();
  routes = { slides: (await import("../../app/api/slides/[id]/chat/route")).POST, page: (await import("../../app/api/pages/[id]/chat/route")).POST };
  const [user] = await db.insert(users).values({ email: "a@example.com", lang: "zh" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  const [member] = await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" }).returning();
  who = { org, user: { ...user, email: "a@example.com" }, member, tokenId: "t" };
  // the test's clock stands still between two writes, which a real database tells apart by microseconds
  await db.execute(sql`create sequence ticks`);
  for (const table of ["generations", "deck_messages"]) await db.execute(sql.raw(`alter table ${table} alter created_at set default now() + nextval('ticks') * interval '1 microsecond'`));
  stopClock();
  mock.method(AbortSignal, "timeout", testClock.deadline);
  session = await encode({ token: { sub: user.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
});

/** Runs `run` as a request of the signed-in person; work it leaves for after the answer is waited for too. */
async function asRequest<T>(run: () => Promise<T>): Promise<T> {
  const cookies = new ResponseCookies(new Headers());
  cookies.set("authjs.session-token", session);
  const request = { type: "request", phase: "action", headers: new Headers({ host: "localhost:3000", "x-forwarded-proto": "http", cookie: `authjs.session-token=${session}` }), cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
  const later: Promise<unknown>[] = [];
  const work = { route: "/chat", incrementalCache: {}, afterContext: { after: (p: Promise<unknown>) => { later.push(p); } } };
  const r = await workAsyncStorage.run(work as never, () => workUnitAsyncStorage.run(request as never, run));
  await Promise.all(later);
  return r;
}

type Ended = { status: "saved"; partial?: boolean } | { status: "failed"; message: Message };
/** Sends one message to a page's chat route and reads its events to the end. */
async function say(id: string, message: string, o: { resume?: boolean; retryOf?: string; attachments?: string[] } = {}): Promise<Ended> {
  const { kind } = await deckOf(id);
  const res = await asRequest(() => routes[kind](new NextRequest(`http://localhost:3000/chat/${id}`, { method: "POST", body: JSON.stringify({ message, ...o }) }), { params: Promise.resolve({ id }) }));
  const body = await res.text();
  assert.equal(res.status, 200, body);
  const last = JSON.parse(body.trim().split("\n\n").at(-1)!.split("\ndata: ")[1]) as { type: string; message: Message; partial?: boolean };
  assert.ok(last.type === "done" || last.type === "error", last.type);
  return last.type === "done" ? { status: "saved", partial: last.partial } : { status: "failed", message: last.message };
}
/** What a page that is opened again says about its last turn. */
const lastRun = async (id: string) => (await import("../slides/last-run")).lastRun(await deckOf(id));
const code = (m: Message | null) => (m as { code: string } | null)?.code;

const data = (key: string, value: number) => `<data>${JSON.stringify({ values: [{ key, label: key, value, source: null }], charts: [] })}</data>`;
const slides = (...md: string[]) => md.map((s) => `<slide>\n${s}\n</slide>`).join("\n");
const WEEK_51 = ["# 第 51 周销售周报", "## 华东 {{v:east}}", "## 下周计划"];
const page = (word: string) => `<!DOCTYPE html><html lang="zh-CN"><head><title>${word}</title></head><body><h1>${word}</h1></body></html>`;

const deckOf = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
/** Everything of the page a turn could damage. */
const content = async (id: string) => {
  const { markdown, title, theme, lang, currentVersionId } = await deckOf(id);
  return { markdown, title, theme, lang, currentVersionId, data: await loadDeckData(id), html: (await currentPageVersion(id))?.html ?? null,
    versions: await db.select().from(deckVersions).where(eq(deckVersions.deckId, id)).orderBy(asc(deckVersions.version)) };
};
const runs = (id: string) => db.select().from(generations).where(eq(generations.deckId, id)).orderBy(asc(generations.createdAt));

const messagesOf = (id: string) => db.select().from(deckMessages).where(eq(deckMessages.deckId, id)).orderBy(asc(deckMessages.createdAt));
const isFree = async (id: string) => { const { lockedBy } = await deckOf(id); return lockedBy === null; };
/** A page of either kind with content and a file, as someone has it who comes back to it every week. */
async function withContent(kind: "slides" | "page") {
  const deck = await newDeck(kind);
  const [file] = await db.insert(knowledgeFiles).values({ orgId: who.org.id, name: "w52.txt", kind: "text", size: 3, purpose: "report", uploadedBy: who.user.id, pages: [{ page: 1, text: "华东 52" }], pageCount: 1 }).returning();
  await db.insert(deckSources).values({ deckId: deck.id, fileId: file.id });
  if (kind === "page") await createPageVersion(deck, page("旧"), who.user.id, "first", null);
  else {
    provide([stream(data("east", 51) + slides(...WEEK_51), "<reply>写好了</reply>", END)]);
    assert.equal((await play(say(deck.id, "做第 51 周销售周报，华东 51"))).status, "saved");
  }
  return { id: deck.id, file: file.id };
}
const newDeck = async (kind: "slides" | "page") => (await db.insert(decks).values({ orgId: who.org.id, ownerId: who.user.id, kind, title: "周报", lang: "zh-CN" }).returning())[0];

/** Writes on and on, a slide every 20 s, and never ends. */
const ENDLESS = stream(...Array.from({ length: 30 }, (_, i) => [slides(`## 新 ${i + 1}`), 20_000]).flat());
const twoSlides = data("east", 52) + slides("# 第 52 周", "## 华东");
/** Sends the parts, then ends the connection: cleanly, or as if the cable were pulled. */
const cutAfter = (how: "end" | "destroy", ...parts: string[]): Answer => async (res, call) => {
  await stream(...parts)(res, call);
  setTimeout(() => (how === "end" ? res.end() : res.destroy()), 2000);
};
const FAULTS: [name: string, after: Answer, code: string, asked: number, tells: RegExp][] = [
  ["the credit is used up", SPENT, "ai.noCredit", 1, /请联系网站管理员充值/],
  ["the key is rejected", refuse(401, { message: "no" }), "ai.unavailable", 1, /AI 暂时用不了/],
  ["too many requests", refuse(429, { message: "slow down" }), "ai.busy", 3, /过一两分钟再试/],
  ["the content is declined", refuse(403, { message: "no", metadata: { reasons: ["violence"], flagged_input: "x" } }), "ai.refused", 1, /换个说法/],
  ["other requests hold the credit all along", HELD("5"), "ai.queueFull", 4, /请过几分钟再试/],
  ["the model never answers", SILENT, "ai.stalled", 2, /请过几分钟再试/],
  ["the model stops halfway, twice", stream(twoSlides, "<slide>\n## 半"), "ai.stalled", 2, /请过几分钟再试/],
  ["the connection ends without an end mark, twice", cutAfter("end", twoSlides), "ai.stalled", 2, /请过几分钟再试/],
  ["the provider reports an error halfway", stream(twoSlides, { error: { code: 502, message: "SECRET-WORDS" } }), "ai.interrupted", 1, /连接中途断了/],
  ["the connection is lost halfway", cutAfter("destroy", twoSlides), "ai.interrupted", 1, /连接中途断了/],
  ["a few words at a time until the time runs out", ENDLESS, "ai.timeout", 1, /请减少材料或页数/],
];

for (const kind of ["slides", "page"] as const) for (const [name, answer, why, asked, tells] of FAULTS) {
  test(`changing ${kind} that have content, ${name}: they stay as they were, unlocked, with the request and its file; a reload finds the reason; trying again works`, async () => {
    const { id, file } = await withContent(kind);
    const old = await content(id);
    let retryOf: string | undefined;
    for (let tries = 1; tries <= 2; tries++) {
      provide([], answer);
      const { result, raw } = await logged(() => play(say(id, "按上周版式更新成第 52 周", { attachments: [file], retryOf })));
      assert.ok(result.status === "failed");
      assert.equal(code(result.message), why);
      assert.match(sentence("zh", result.message), tells);
      assert.equal(requests.length, asked);
      assert.doesNotMatch(raw, /SECRET/);
      assert.deepEqual(await content(id), old);
      assert.ok(await isFree(id));
      const asks = (await messagesOf(id)).filter((m) => m.content === "按上周版式更新成第 52 周");
      assert.deepEqual(asks.map((m) => m.attachments), [[file]], "the request is there once, with its file");
      retryOf = asks[0].id;
      assert.deepEqual(await lastRun(id), { error: result.message, unfinished: null });
    }
    provide(kind === "slides" ? [stream(twoSlides, "<reply>更新了</reply>", END)] : [stream(JSON.stringify({ mode: "rewrite", edits: [], reply: "", replyLang: "zh-CN" }), END), stream(page("第 52 周"), "<reply>更新了</reply>", END)]);
    assert.equal((await play(say(id, "按上周版式更新成第 52 周", { attachments: [file], retryOf }))).status, "saved");
    const now = await content(id);
    assert.match(now.html ?? now.markdown, /第 52 周/);
    assert.equal(now.versions.length, old.versions.length + 1, "the failed ones left no version");
    assert.deepEqual(await lastRun(id), { error: null, unfinished: null });
  });
}

test("new slides whose stream ends between two slides without an end mark are not taken for finished: the rest is asked for", async () => {
  const { id } = await newDeck("slides");
  provide([cutAfter("end", slides("# 一", "## 二"))], stream(slides("## 三"), "<reply>好了</reply>", END));
  const { result } = await logged(() => play(say(id, "写三页")));
  assert.equal(result.status, "saved");
  assert.deepEqual(reportSlides((await deckOf(id)).markdown), ["# 一", "## 二", "## 三"], "saved without its last slide");
});

test("a small change refused for credit is not followed by a rewrite, and one whose edit does not apply is", async () => {
  const deck = await newDeck("page");
  await createPageVersion(deck, page("旧"), who.user.id, "first", null);
  provide([SPENT]);
  await logged(() => play(say(deck.id, "标题大一点")));
  assert.equal(requests.length, 1);

  const edit = JSON.stringify({ mode: "patch", edits: [{ find: "not there", replace: "x" }], reply: "", replyLang: "zh-CN" });
  provide([stream(edit, END), SPENT]);
  await logged(() => play(say(deck.id, "标题大一点")));
  assert.deepEqual(requests.map((r) => r.body.max_tokens), [8000, 32000]);
  assert.equal(code((await lastRun(deck.id)).error), "ai.noCredit");
});

test("a new page is written in parts: what was finished is there after a reload, and going on adds the rest without touching it", async () => {
  const { id } = await newDeck("slides");
  provide([stream(data("east", 51) + slides(WEEK_51[0]), 60_000 - 20_000, slides(WEEK_51[1]), ...Array.from({ length: 20 }, () => [20_000, " "]).flat())]);
  const first = await logged(() => play(say(id, "做第 51 周销售周报，华东 51")));
  assert.ok(first.result.status === "saved" && first.result.partial);
  const part = await content(id);
  assert.deepEqual(reportSlides(part.markdown), WEEK_51.slice(0, 2));
  assert.equal(part.versions.length, 1);
  const line = first.lines.find((l) => l.step === "AI ran out of time")!.at;
  assert.deepEqual([line.stage, line.deck, line.requests], ["slides", id, 1]);
  assert.ok((line.afterMs as number) >= 279_000 && (line.textMs as number) < 5000 && (line.chars as number) > 50, JSON.stringify(line));

  const { error, unfinished } = await lastRun(id);
  assert.match(sentence("zh", error!), /前 2 页已经写好/);
  assert.deepEqual(unfinished, { instruction: "做第 51 周销售周报，华东 51" });

  provide([SPENT]);
  await logged(() => play(say(id, "继续写完剩下的页", { resume: true })));
  assert.deepEqual(await content(id), part, "going on in vain changes nothing");
  assert.ok((await lastRun(id)).unfinished, "and can be tried again");

  provide([stream(slides(WEEK_51[2]), "<reply>都写完了</reply>", END)]);
  const more = await play(say(id, "继续写完剩下的页", { resume: true }));
  assert.ok(more.status === "saved" && !more.partial);
  const all = await content(id);
  assert.deepEqual(reportSlides(all.markdown), WEEK_51);
  assert.equal(all.data.values.east.value, 51);
  assert.equal((await db.select().from(deckValues).where(eq(deckValues.deckId, id))).length, 1);
  assert.deepEqual(await lastRun(id), { error: null, unfinished: null });
});

test("what the cancelled request sends later is in nothing that is saved", async () => {
  const { id } = await newDeck("slides");
  provide([stream(slides("# 一"), "<slide>\n## GHOST", 48_000, "\n</slide>", slides("# GHOST"), "<reply>GHOST</reply>", END), stream(5000, slides("## 二"), "<reply>好了</reply>", END)]);
  assert.equal((await logged(() => play(say(id, "写两页")))).result.status, "saved");
  assert.deepEqual(reportSlides((await deckOf(id)).markdown), ["# 一", "## 二"]);
  assert.doesNotMatch(JSON.stringify([await content(id), await db.select().from(deckMessages).where(eq(deckMessages.deckId, id))]), /GHOST/);
});

test("a run that went well keeps how long the first text and the whole turn took", async () => {
  const { id } = await newDeck("slides");
  provide([stream(50_000, slides("# 一"), 40_000, "<reply>好</reply>", END)]);
  await play(say(id, "写一页"));
  const free = await newDeck("page");
  provide([stream(50_000, page("新"), 40_000, "<reply>好</reply>", END)]);
  await play(say(free.id, "写一页"));
  for (const deck of [id, free.id]) {
    const [{ input, status, durationMs }] = await runs(deck);
    assert.equal(status, "ok");
    assert.ok((input.textMs as number) >= 50_000 && (input.textMs as number) < 55_000, JSON.stringify(input));
    assert.ok((input.turnMs as number) >= 90_000 && durationMs! >= 90_000 && (input.turnMs as number) < 100_000, JSON.stringify(input));
    assert.equal(input.requests, 1);
  }
});

test("through the connector: the reason is what read_page says, and a page written in part says what is missing", async () => {
  const generate = async (kind: "slides" | "page", next: Answer[], after: Answer | null = null) => {
    provide(next, after);
    let work: (() => Promise<void>) | null = null;
    const { id } = await startGeneration(who, { instruction: "Write two slides about pumps", kind }, (w) => { work = w; });
    await logged(() => play(work!()));
    return readPage(who, id, async () => assert.fail("a failed run is not interrupted"));
  };
  for (const kind of ["slides", "page"] as const) {
    const spent = await generate(kind, [SPENT]);
    assert.equal(spent.status, "failed");
    assert.match((spent as { error: string }).error, /AI credit has run out.*site administrator/);
    const silent = await generate(kind, [], SILENT);
    assert.match((silent as { error: string }).error, /did not answer/);
    assert.equal(requests.length, 2);
    // the 120 s count from sending; a request is noted when it arrives, which the clock may put a step later
    assert.ok(requests[1].at - requests[0].at >= 115_000);
  }
  const part = await generate("slides", [stream(slides("# Pumps")), SILENT]);
  assert.equal(part.status, "ready");
  assert.deepEqual((part as { slides: string[] }).slides, ["# Pumps"]);
  assert.match((part as { incomplete: string }).incomplete, /first 1 slides? .*update_page/);
});
