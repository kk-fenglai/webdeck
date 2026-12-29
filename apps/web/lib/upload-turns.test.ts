// When a file's turn to be read comes, and when it comes too late: the real routes, database and reading program, with a
// clock that this test moves for the code that counts the time, and for no other: the database has times of its own. What the host does with a request that runs out of time is not covered here.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import "./extract/test-reader";
import test, { afterEach, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as breath } from "node:timers/promises";
import { NextRequest } from "next/server";
import { newToken } from "./api-tokens";
import { newBatch, seal } from "./connect/files";
import { resource } from "./connect/request";
import { reading } from "./connector/generation";
import { db } from "./db";
import { apiTokens, blobs, connections, decks, deckSources, knowledgeFiles, members, orgs, users } from "./db/schema";
import { newKey } from "./upload-ticket";

const BUSY = /many files are being read right now/, NOT_READ = /could not finish reading it/;
const S = 1000;
const { token, hash, prefix } = newToken();
before(async () => {
  await migrated();
  await db.insert(users).values({ id: "a", email: "a@example.com", lang: "en" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values({ id: "a-org", orgId: "org", userId: "a", role: "admin" });
  await db.insert(connections).values({ id: "app", memberId: "a-org", sessionVersion: 0, clientId: "https://claude.ai/x", app: "Claude", resource: resource() });
  await db.insert(apiTokens).values({ orgId: "org", userId: "a", name: "t", hash, prefix });
  await db.insert(decks).values({ id: "deck", orgId: "org", ownerId: "a", kind: "slides", title: "Offer", lang: "en" });
  // loaded before the clock is held
  await Promise.all([import("../app/api/slides/[id]/files/route"), import("../app/api/knowledge/route"), import("../app/api/mcp/files/route"), import("../app/api/connect/files/route")]);
});

let log: string[] = [], fetching = 0;
let now = 0;
const timers = new Map<object, { at: number; run: () => void }>();
/** The times that timers were set to, in the order they were set. */
let armed: number[] = [];
/** Whether the line that asks for the time is in lib/extract/turn.ts or a route. */
const counts = () => /[\\/](extract[\\/]turn|route)\.ts/.test(new Error().stack!.split("\n").slice(1).find((l) => !/upload-turns\.test|node:internal/.test(l)) ?? "");
/** Moves the clock and then runs what is due. */
function pass(ms: number) {
  now += ms;
  for (const [timer, { at, run }] of [...timers].sort(([, a], [, b]) => a.at - b.at)) if (at <= now && timers.delete(timer)) run();
}
beforeEach(async () => {
  await db.delete(deckSources); await db.delete(knowledgeFiles); await db.delete(blobs);
  log = []; fetching = 0; armed = [];
  mock.method(console, "error", (...line: unknown[]) => { log.push(line.join(" ")); });
  now = Date.now(); timers.clear();
  const { setTimeout: set, clearTimeout: clear } = globalThis, time = Date.now;
  mock.method(Date, "now", () => (counts() ? now : time()));
  mock.method(globalThis, "setTimeout", (run: (...more: unknown[]) => void, ms = 0, ...more: unknown[]) => {
    if (!counts()) return set(run, ms, ...more);
    const timer = {};
    timers.set(timer, { at: now + ms, run: () => run(...more) }); armed.push(ms);
    return timer;
  });
  mock.method(globalThis, "clearTimeout", (timer: NodeJS.Timeout | undefined) => { if (!timers.delete(timer as object)) clear(timer); });
  const select = db.select.bind(db) as (...a: unknown[]) => { from: (t: unknown) => unknown };
  mock.method(db, "select", (...a: unknown[]) => {
    const q = select(...a), from = q.from.bind(q);
    // fetching the file from the store takes this long
    q.from = (t) => { if (t === blobs && fetching) { const took = fetching; fetching = 0; pass(took); } return from(t); };
    return q;
  });
});
/** Lets go of what a failed test still holds, so that the next one finds nobody in line. */
let letGo: (() => void)[] = [];
afterEach(() => { mock.restoreAll(); for (const end of letGo) end(); letGo = []; });

const put = async () => { const key = newKey("org", "prices.csv"); await db.insert(blobs).values({ key, mime: "text/csv", data: Buffer.from("Model,Price\nK-200,1180\n").toString("base64"), size: 23 }); return key; };
const post = (path: string, body: unknown, headers = {}) => new NextRequest(`http://localhost:3000${path}`, { method: "POST", headers, body: JSON.stringify(body) });
const bearer = { authorization: `Bearer ${token}` };
type Answer = { status: number; said: string };
const answered = async (res: Response): Promise<Answer> => {
  const { error } = await res.json();
  const { sentence } = await import("./i18n/errors");
  return { status: res.status, said: typeof error === "string" ? error : error ? sentence("en", error) : "" };
};
/** The ways a file comes in that is in the store already. */
const STORED: Record<string, (key: string) => Promise<Answer>> = {
  "a project": async (key) => answered((await actAs("a", async () => (await import("../app/api/slides/[id]/files/route")).POST(post("/api", { key }), { params: Promise.resolve({ id: "deck" }) }))).value!),
  "the knowledge base": async (key) => answered((await actAs("a", async () => (await import("../app/api/knowledge/route")).POST(post("/api/knowledge?space=org", { key })))).value!),
  "the connector": async (key) => answered(await (await import("../app/api/mcp/files/route")).POST(post("/api/mcp/files", { key }, { ...bearer, "content-type": "application/json" }))),
  "the page for an app": async (key) => { const note = await seal("page", newBatch("app")); return answered((await actAs("a", async () => (await import("../app/api/connect/files/route")).POST(post("/api/connect/files", { note, key }, { origin: "http://localhost:3000", host: "localhost:3000" })))).value!); },
};
/** A file sent to the connector itself, all of it there after `took`. */
async function sent(took = 0): Promise<Answer> {
  const form = new Response((() => { const f = new FormData(); f.append("file", new File(["Model,Price\nK-200,1180\n"], "prices.csv")); return f; })());
  const bytes = new Uint8Array(await form.arrayBuffer());
  const body = new ReadableStream({ pull(c) { if (took) pass(took); c.enqueue(bytes); c.close(); } }, { highWaterMark: 0 });
  return answered(await (await import("../app/api/mcp/files/route")).POST(new NextRequest("http://localhost:3000/api/mcp/files", { method: "POST", headers: { ...bearer, "content-type": form.headers.get("content-type")! }, body, duplex: "half" } as never)));
}

const line = () => globalThis.__webdeck_reading!;
/** Someone else's file is being read, until `end`. */
function othersRead() {
  line().busy = true;
  let over = false;
  const end = () => { if (over) return; over = true; const next = line().waiting.shift(); if (next) next(); else line().busy = false; };
  letGo.push(end);
  return { end };
}
async function until(what: () => boolean) { for (const from = performance.now(); performance.now() - from < 20_000; ) { if (what()) return; await breath(); } assert.fail("it never came to that"); }
/** The answer, or a failure when none comes. */
async function soon(answer: Promise<Answer>): Promise<Answer> {
  let got: Answer | undefined, failed: unknown;
  answer.then((a) => { got = a; }, (e) => { failed = e; });
  await until(() => !!got || !!failed);
  if (!got) throw failed;
  return got;
}
const waiting = () => until(() => line().waiting.length === 1);
/** Someone else's file is in the connector's own line, until `end`. */
async function othersSent() {
  armed = [];
  let end = () => {};
  const done = reading(() => new Promise<void>((r) => { end = r; }));
  await breath();
  letGo.push(() => end());
  return { end() { end(); return done; } };
}
/** A file has begun to wait in the connector's own line, which it may for `ms`. */
const inLine = (ms: number) => until(() => armed.includes(ms + 1));
const kept = async () => [(await db.select({ id: knowledgeFiles.id }).from(knowledgeFiles)).length, (await db.select({ key: blobs.key }).from(blobs)).length];

for (const [where, send] of Object.entries(STORED)) {
  test(`${where}: a file that took 90 seconds to fetch may wait another 60, and is not begun after that even when it is its turn`, async () => {
    for (const [wait, status] of [[60 * S, 200], [60 * S + 1, 503]] as const) {
      const others = othersRead();
      fetching = 90 * S;
      const answer = send(await put());
      await waiting();
      // the clock moves without its timers, as when the server was busy: whoever's turn it is looks at the time again
      now += wait;
      others.end();
      const { status: got, said } = await soon(answer);
      assert.equal(got, status, said);
      if (status === 503) assert.match(said, BUSY);
    }
    assert.deepEqual(await kept(), [1, 1], "of the refused one neither a record nor a stored file is left");
    assert.match(log.join("\n"), /file not read .*"code":"queue"/);
    assert.equal((await send(await put())).status, 200, "sent again it is read");
  });

  test(`${where}: a file that came quickly waits for its turn for 90 seconds and no longer`, async () => {
    for (const [wait, status] of [[90 * S, 200], [90 * S + 1, 503]] as const) {
      const others = othersRead();
      const answer = send(await put());
      await waiting();
      pass(wait);
      others.end();
      assert.equal((await soon(answer)).status, status);
    }
  });

  test(`${where}: a file that is too late without having waited is not told that others were being read`, async () => {
    fetching = 150 * S + 1;
    const { status, said } = await send(await put());
    assert.equal(status, 503);
    assert.match(said, NOT_READ);
    assert.doesNotMatch(said, BUSY);
    assert.deepEqual(await kept(), [0, 0]);
  });
}

test("a file sent to the connector that took 60 seconds to arrive is read when nobody is before it, and refused when it would have to wait", async () => {
  assert.equal((await sent(60 * S)).status, 200);
  const others = othersRead();
  const answer = sent(60 * S);
  await waiting();
  pass(1);
  const { status, said } = await soon(answer);
  others.end();
  assert.equal(status, 503);
  assert.match(said, BUSY);
  assert.deepEqual(await kept(), [1, 1]);
  assert.equal((await sent()).status, 200);
});

test("a file that is still on its way to the connector after 60 seconds is told that, unless it waited for others first", async () => {
  const late = await sent(60 * S + 1);
  assert.deepEqual(late, { status: 408, said: "The upload took too long to arrive." });
  const others = await othersSent();
  const answer = sent(30 * S + 1);
  await inLine(60 * S);
  pass(30 * S);
  await others.end();
  const { status, said } = await soon(answer);
  assert.equal(status, 503);
  assert.match(said, BUSY);
});

for (const [how, limit] of [["sent", 60 * S], ["stored", 150 * S]] as const) test(`the connector's own line counts: a file ${how === "sent" ? "sent to it" : "it is told to fetch"} is refused after ${limit / S} seconds, while the one before it goes on`, async () => {
  for (const [wait, status] of [[limit, 200], [limit + 1, 503]] as const) {
    const others = await othersSent();
    const before = await kept();
    const answer = how === "sent" ? sent() : STORED["the connector"](await put());
    await inLine(limit);
    pass(wait);
    if (status === 503) {
      const { status: got, said } = await soon(answer); // and nobody has let go of the line
      assert.equal(got, 503);
      assert.match(said, BUSY);
      assert.deepEqual(await kept(), before);
    }
    await others.end();
    if (status === 200) assert.equal((await soon(answer)).status, 200);
  }
  assert.equal((await sent()).status, 200, "the line goes on without the one that left");
});

test("a refused repeat of a request that had gone through leaves the file it kept", async () => {
  const key = await put();
  assert.equal((await STORED["the connector"](key)).status, 200);
  fetching = 150 * S + 1;
  assert.equal((await STORED["the connector"](key)).status, 503);
  assert.deepEqual(await kept(), [1, 1]);
});
