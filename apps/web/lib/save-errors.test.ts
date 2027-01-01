// What a failed save tells the person, the run record and the server log. Real queries against a database that refuses
// the write; everything the person or the model wrote carries MARK, so any quote of it shows.
import "./connector/test-env";
import "./extract/test-reader";
import { migrated } from "./db/test-db";
import test, { afterEach, before, mock } from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { decks, deckVersions, generations, knowledgeFiles, members, orgs, users } from "./db/schema";
import { logRun } from "./ai/client";
import type { StreamEnd } from "./ai/slides";
import { msg, sentence } from "./i18n/errors";
import { createPageVersion } from "./publish";
import { runPageTurn, type PageTurnOutcome } from "./pages/run-page-turn";
import { runTurn, type TurnOutcome } from "./slides/run-turn";
import { saveReply, saveTurn } from "./slides/store";
import { startGeneration } from "./connector/generation";
import { answer } from "./connector/protocol";

const LEAK = /MARK|Failed query|insert into|update "|params|violates|<html/i;
const html = (word: string) => `<!DOCTYPE html><html lang="en"><head><title>${word}</title></head><body><p>${word}</p></body></html>`;
const end: StreamEnd = { stop: "complete", usage: null };

let who: { org: typeof orgs.$inferSelect; user: typeof users.$inferSelect & { email: string }; member: typeof members.$inferSelect; tokenId: string };
before(async () => {
  await migrated();
  const [user] = await db.insert(users).values({ email: "a@example.com" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  const [member] = await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" }).returning();
  who = { org, user: { ...user, email: "a@example.com" }, member, tokenId: "t" };
  await db.execute(sql.raw(`create function refuse() returns trigger language plpgsql as $$ begin
    raise exception E'MARK-message\\n    at MARK-frame (MARK.js:1:1)' using errcode = '23514', detail = 'MARK-detail', hint = 'MARK-hint', table = 'MARK a sentence', constraint = 'save_must_fail'; end $$`));
});
afterEach(() => mock.restoreAll());

/** Makes the database refuse writes to `table` while `run` goes on. */
async function refusing<T>(table: string, how: "constraint" | "trigger" | "at commit", run: () => Promise<T>): Promise<T> {
  const on = how === "constraint" ? `alter table ${table} add constraint save_must_fail check (false) not valid`
    : how === "trigger" ? `create trigger save_must_fail before insert on ${table} for each row execute function refuse()`
    : `create constraint trigger save_must_fail after insert on ${table} deferrable initially deferred for each row execute function refuse()`;
  await db.execute(sql.raw(on));
  try { return await run(); } finally {
    await db.execute(sql.raw(how === "constraint" ? `alter table ${table} drop constraint save_must_fail` : `drop trigger save_must_fail on ${table}`));
  }
}

async function logged<T>(run: () => Promise<T>): Promise<{ result: T; log: string }> {
  const lines: string[] = [];
  const spies = (["error", "warn", "log"] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { lines.push(format(...a)); }));
  try { return { result: await run(), log: lines.join("\n") }; } finally { spies.forEach((s) => s.mock.restore()); }
}

const records = (deckId: string) => db.select({ error: generations.error }).from(generations).where(eq(generations.deckId, deckId)).then((rows) => rows.flatMap((r) => r.error ?? []));
const stored = async (deckId: string) => ({
  deck: (await db.select().from(decks).where(eq(decks.id, deckId)))[0],
  versions: (await db.select({ id: deckVersions.id }).from(deckVersions).where(eq(deckVersions.deckId, deckId))).length,
});

type Outcome = TurnOutcome | PageTurnOutcome;
type Made = { id: string; turn: (before?: () => Promise<unknown>, answerText?: string) => Promise<Outcome> };

/** A page of each kind that has a first version, and a turn on it whose model answer is fixed. */
const KINDS: Record<"slides" | "page", () => Promise<Made>> = {
  async slides() {
    const [row] = await db.insert(decks).values({ orgId: who.org.id, ownerId: who.user.id, kind: "slides", title: "Offer", lang: "en", markdown: "# Before" }).returning();
    const turn = async (before?: () => Promise<unknown>, answerText = "<slide>\n# MARK-slide\n</slide><reply>MARK-reply</reply>") => runTurn({
      deck: (await stored(row.id)).deck, org: who.org, userId: who.user.id, turnId: "m", message: "MARK-request", slideIndex: null, uiLang: "zh", slides: ["# Before"], page: true,
      stored: [], data: { values: {}, charts: {} }, sources: [], mayAsk: true, signal: new AbortController().signal,
    }, { stream: async function* () { yield answerText; await before?.(); yield end; }, save: saveTurn, reply: saveReply, log: logRun, cards: async () => [], whyNotStart: async () => null, charge: async () => null });
    assert.equal((await turn()).status, "saved");
    return { id: row.id, turn };
  },
  async page() {
    const [row] = await db.insert(decks).values({ orgId: who.org.id, ownerId: who.user.id, kind: "page", title: "Thermos", lang: "en" }).returning();
    await createPageVersion(row, html("Before"), who.user.id, "first", null);
    const turn = async (before?: () => Promise<unknown>) => runPageTurn({
      deck: (await stored(row.id)).deck, userId: who.user.id, turnId: "m", read: { files: 0, read: 0 }, message: "MARK-request", replyContext: { earlier: [], uiLang: "zh" }, author: { kind: "company", name: "Kaiyue" },
      attachments: [], signal: new AbortController().signal, onEvent: () => {},
    }, {
      draft: async function* () { yield html("MARK-page"); yield end; }, rewrite: async function* () { yield html("MARK-page"); await before?.(); yield end; },
      edit: async () => ({ mode: "rewrite", edits: [], reply: "", replyLang: null, usage: null }),
      resolveImages: async (r) => ({ html: r.html, generated: 0, uploaded: 0, leftover: 0, over: 0, failed: 0, used: [] }),
      save: createPageVersion, reply: saveReply, acquire: async () => true, release: async () => {}, log: logRun, cards: async () => [], whyNotStart: async () => null, charge: async () => null,
      current: async () => { const { deck } = await stored(row.id); const [v] = await db.select().from(deckVersions).where(eq(deckVersions.id, deck.currentVersionId!)); return { versionId: v.id, html: v.html }; },
      holder: async () => null, clock: { now: Date.now, deadline: () => new AbortController().signal },
    });
    return { id: row.id, turn };
  },
};

for (const kind of ["slides", "page"] as const) for (const how of ["constraint", "trigger", "at commit"] as const) {
  test(`${kind}, refused by ${how === "at commit" ? "a check at commit" : `a ${how}`}: the person reads what to do, no content leaves the database error, and trying again works`, async () => {
    const { id, turn } = await KINDS[kind]();
    const before = await stored(id);
    const { result, log } = await logged(() => refusing("deck_versions", how, () => turn()));

    assert.ok(result.status === "failed");
    const errors = await records(id);
    assert.doesNotMatch(JSON.stringify([result.message, errors]) + log, LEAK);
    assert.match(sentence("zh", result.message), /没有保存.*原来的内容没有变.*再试一次.*联系网站管理员/);
    assert.match(sentence("en", result.message), /^This was not saved.*unchanged.*try again.*administrator/);
    assert.deepEqual(errors, [result.message]);
    for (const part of ['"stage":"save"', '"sqlstate":"23514"', `"deck":"${id}"`, '"constraint":"save_must_fail"', '"stack":["at ']) assert.ok(log.includes(part), `${part} in ${log}`);

    assert.deepEqual(await stored(id), before);
    assert.equal((await turn()).status, "saved");
    assert.equal((await stored(id)).versions, before.versions + 1);
  });

  if (how === "constraint") test(`${kind}: a connection lost while committing is not reported as "not saved"`, async () => {
    const { id, turn } = await KINDS[kind]();
    const { versions } = await stored(id);
    const real = db.transaction.bind(db) as (fn: (tx: never) => Promise<unknown>) => Promise<unknown>;
    mock.method(db, "transaction", async (fn: (tx: never) => Promise<unknown>) => { await real(fn); throw new Error("Connection terminated: MARK"); });
    const { result, log } = await logged(() => turn());
    assert.ok(result.status === "failed");
    assert.doesNotMatch(JSON.stringify(result.message) + log, LEAK);
    assert.match(sentence("zh", result.message), /不能确定.*刷新/);
    assert.match(sentence("en", result.message), /can't tell.*Refresh/);
    assert.equal((await stored(id)).versions, versions + 1);
  });

  if (how === "constraint") test(`${kind}: a reason meant for the person is kept`, async () => {
    const { id, turn } = await KINDS[kind]();
    const gone = await logged(() => turn(() => db.delete(decks).where(eq(decks.id, id))));
    assert.deepEqual(gone.result, { status: "failed", message: msg("save.refused", { reason: msg(kind === "page" ? "page.missing" : "slides.missing") }) });
  });
}

test("a page that got a new version meanwhile still says so", async () => {
  const { id, turn } = await KINDS.page();
  const { deck } = await stored(id);
  const r = await turn(() => createPageVersion(deck, html("Other"), who.user.id, "other", deck.currentVersionId));
  assert.deepEqual(r, { status: "failed", message: msg("save.refused", { reason: msg("page.stale") }) });
});

test("data the model broke is not quoted to the person or in the run record", async () => {
  const { id, turn } = await KINDS.slides();
  const { result } = await logged(() => turn(undefined, '<data>{"values":[{"key":"MARK-key" MARK-value}]}</data>'));
  assert.ok(result.status === "failed");
  assert.doesNotMatch(JSON.stringify([result.message, await records(id)]), LEAK);
  assert.match(sentence("en", result.message), /^The AI wrote its data in a broken format/);
});

test("a run record that cannot be written logs no content", async () => {
  const { log } = await logged(() => refusing("generations", "constraint", () => logRun({ orgId: who.org.id, kind: "page", input: { instruction: "MARK-request" }, durationMs: 0, status: "ok" })));
  assert.match(log, /logRun.*"sqlstate":"23514"/);
  assert.doesNotMatch(log, LEAK);
});

test("connector: material that cannot be kept, and a save that fails, leave no content in the log, the record or the answer", async () => {
  let work = async () => {};
  const { id } = await startGeneration(who, { user_agreed: true, instruction: "MARK-request", text: "MARK-text" }, (w) => { work = w; });
  const made = await logged(() => refusing("knowledge_files", "constraint", () => work()));
  const errors = JSON.stringify(await records(id));
  assert.deepEqual(await records(id), [msg("turn.internal")]);
  assert.match(made.log, /"stage":"connector".*"sqlstate":"23514"/);
  assert.doesNotMatch(errors + made.log, LEAK);

  const page = await KINDS.page();
  const call = async (name: string, args: object) => ((await answer({ id: 1, method: "tools/call", params: { name, arguments: args } }, who, () => {})) as { result: { isError?: boolean; content: { text: string }[] } }).result;
  const { revision } = JSON.parse((await call("read_page", { id: page.id })).content[0].text);
  const { result, log } = await logged(() => refusing("deck_versions", "constraint", () => call("update_page", { id: page.id, revision, html: html("MARK-page") })));
  assert.equal(result.isError, true);
  assert.match(log, /"tool":"update_page".*"sqlstate":"23514"/);
  assert.doesNotMatch(result.content[0].text + log, LEAK);
});

test("connector: an address that cannot be opened is reported in words, without the host or the network error", async () => {
  let work = async () => {};
  const { id } = await startGeneration(who, { user_agreed: true, instruction: "make a page", urls: ["http://mark-host.invalid/MARK"] }, (w) => { work = w; });
  await logged(() => work());
  const [file] = await db.select({ error: knowledgeFiles.error }).from(knowledgeFiles).where(eq(knowledgeFiles.sourceUrl, "http://mark-host.invalid/MARK"));
  assert.match(sentence("en", file.error!), /^Read failed: .*the address cannot be opened/);
  assert.deepEqual(await records(id), [msg("turn.material")]);
});
