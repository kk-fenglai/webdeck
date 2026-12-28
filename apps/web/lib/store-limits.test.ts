// A file store that goes quiet: every step gives up in time, breaks the connection off, and the person reads what happened
// rather than that their file is not there. A store in this process plays the real one, and time runs `speed` times faster.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { after, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "./db";
import { newKey } from "./upload-ticket";
import { apiTokens, decks, deckSources, knowledgeFiles, members, orgs, pageImages, users } from "./db/schema";

const FAST = 60;
/** Short limits need a slower clock, or a busy machine alone uses them up. */
const SLOWER = 12;
let speed = FAST;
const MB = 1024 * 1024;
type Answer = (req: IncomingMessage, res: ServerResponse) => unknown;

const refusal = (status: number, code: string): Answer => (req, res) => { req.resume(); res.writeHead(status, { "content-type": "application/xml" }).end(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>no</Message></Error>`); };
const silent: Answer = (req) => { req.resume(); };
const stopsHalfway: Answer = (req, res) => { req.resume(); res.writeHead(200, { "content-length": 1000, "content-type": "text/csv" }).write("Model"); };
const missing = refusal(404, "NoSuchKey");

let answer: Answer = silent;
let asked: string[] = [];
/** Questions the store has not answered yet: how many there are, and the most there were. */
let open = 0, most = 0;
/** Connections to the store, asked over or not. */
let lines = 0;
const store = createServer((req, res) => {
  asked.push(`${req.method} ${new URL(req.url!, "http://x").pathname}`);
  most = Math.max(most, ++open);
  res.on("close", () => { open--; });
  answer(req, res);
});

let storage: typeof import("./storage");
store.on("connection", (line) => { lines++; line.on("close", () => { lines--; }); });
before(async () => {
  await new Promise<void>((r) => store.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { S3_BUCKET: "b", S3_ENDPOINT: `http://127.0.0.1:${(store.address() as AddressInfo).port}`, S3_ACCESS_KEY_ID: "a", S3_SECRET_ACCESS_KEY: "b" });
  storage = await import("./storage");
  await import("@aws-sdk/client-s3"); // loading it takes seconds, which are not the store's
  await migrated();
  await db.insert(users).values({ id: "a", email: "a@example.com", lang: "en" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values({ orgId: "org", userId: "a", role: "admin" });
  const later = setTimeout, signalAfter = AbortSignal.timeout.bind(AbortSignal);
  mock.method(globalThis, "setTimeout", (run: () => void, ms = 0, ...args: []) => later(run, ms / speed, ...args));
  mock.method(AbortSignal, "timeout", (ms: number) => signalAfter(Math.ceil(ms / speed)));
});
after(() => { mock.restoreAll(); store.close(); store.closeAllConnections(); });
let logs: string[] = [];
beforeEach(async () => {
  speed = FAST;
  // a step that a failed test left behind asks again when it is cut off, and ends when it is refused
  answer = refusal(403, "AccessDenied");
  for (store.closeAllConnections(); open || lines; ) await sleep(5);
  most = 0;
  await db.delete(knowledgeFiles);
  answer = silent; asked = []; logs = []; mock.method(console, "error", (...line: unknown[]) => { logs.push(line.join(" ")); });
});

/** How long `run` took, in the seconds it would take at normal speed, and that it left no connection behind. */
async function seconds(run: () => Promise<unknown>) {
  const from = performance.now();
  await run();
  const took = ((performance.now() - from) * speed) / 1000;
  for (let i = 0; lines && i < 50; i++) await sleep(10);
  assert.equal(lines, 0, "the connection is still there");
  return took;
}
const HANGS = { timeout: 15_000 };

for (const [how, reply] of [["never answers", silent], ["stops halfway through its answer", stopsHalfway]] as const) test(`a store that ${how} is given up in time, and nothing goes on behind it`, HANGS, async () => {
  answer = reply;
  const limit = 90 + 25;
  assert.ok(await seconds(() => assert.rejects(storage.getObject("k"), { name: "TimeoutError" })) < limit);
  if (reply === silent) assert.ok(await seconds(() => assert.rejects(storage.putObject("k", new Uint8Array(10)), { name: "TimeoutError" })) < limit);
});

test("a store that has trouble again and again is given up within the same limit", HANGS, async () => {
  answer = async (req, res) => { req.resume(); await sleep(40_000 / speed); refusal(503, "SlowDown")(req, res); };
  assert.ok(await seconds(() => assert.rejects(storage.getObject("k"), { name: "TimeoutError" })) < 90 + 25);
  assert.ok(asked.length > 1);
});

test("a big file on a slow line arrives whole, up and down", { timeout: 30_000 }, async () => {
  const big = Buffer.alloc(5 * MB, "allpage");
  const PARTS = 50, part = big.length / PARTS, pause = 60_000 / speed / PARTS;
  let got = 0;
  answer = async (req, res) => { let waited = 0; for await (const chunk of req) { got += chunk.length; for (; waited * part < got; waited++) await sleep(pause); } res.end(); };
  const up = await seconds(() => storage.putObject("k", big, "application/pdf"));
  assert.equal(got, big.length);
  answer = async (_req, res) => {
    res.writeHead(200, { "content-length": big.length, "content-type": "application/pdf" });
    for (let i = 0; i < PARTS; i++) { res.write(big.subarray(i * part, (i + 1) * part)); await sleep(pause); }
    res.end();
  };
  let back: Awaited<ReturnType<typeof storage.getObject>> = null;
  const down = await seconds(async () => { back = await storage.getObject("k"); });
  assert.ok(Buffer.from(back!.data).equals(big));
  assert.ok(up > 45 && down > 45, `slower than any limit on a pause: ${up} s, ${down} s`);
});

test("only the store's word that there is no such file counts as that", HANGS, async () => {
  answer = missing;
  assert.equal(await storage.getObject("k"), null);
  for (const [status, code] of [[403, "AccessDenied"], [404, "NoSuchBucket"], [500, "InternalError"]] as const) {
    answer = refusal(status, code);
    await assert.rejects(storage.getObject("k"), code);
  }
});

const post = (url: string, body: unknown) => new NextRequest(`http://localhost:3000${url}`, { method: "POST", body: JSON.stringify(body) });
const params = <T>(value: T) => ({ params: Promise.resolve(value) });
const newDeck = async (kind: "slides" | "page" = "slides") => (await db.insert(decks).values({ orgId: "org", ownerId: "a", kind, title: "Offer", lang: "en" }).returning())[0].id;
const newFile = async (purpose: "report" | "knowledge") => (await db.insert(knowledgeFiles).values({ orgId: "org", name: "prices.csv", kind: "csv", purpose, storageKey: `org/${crypto.randomUUID()}/prices.csv`, uploadedBy: "a" }).returning())[0];
const KEY = newKey("org", "prices.csv");
const NOT_READ = { error: { code: "read.failed", params: { reason: { code: "read.internal" } } } };

for (const where of ["a project", "the knowledge base"]) test(`a file added to ${where} is not called missing when the store does not answer`, HANGS, async () => {
  const deck = await newDeck();
  const attach = async () => {
    const { value } = await actAs("a", async () => (where === "a project"
      ? (await import("../app/api/slides/[id]/files/route")).POST(post("/api", { key: KEY }), params({ id: deck }))
      : (await import("../app/api/knowledge/route")).POST(post("/api/knowledge?space=org", { key: KEY }))));
    return [value!.status, await value!.json()];
  };
  assert.deepEqual(await attach(), [503, NOT_READ]);
  assert.match(logs.join("\n"), /^\[webdeck\] failed \{"stage":"read upload".*TimeoutError/);
  answer = missing;
  assert.deepEqual(await attach(), [400, { error: { code: "upload.missing" } }]);
  assert.equal((await db.select().from(knowledgeFiles)).length, 0);
});

test("Claude is not told to send a file again that the store has", HANGS, async () => {
  const { newToken } = await import("./api-tokens");
  const { POST } = await import("../app/api/mcp/files/route");
  const { token, hash, prefix } = newToken();
  await db.insert(apiTokens).values({ orgId: "org", userId: "a", name: "t", hash, prefix });
  const send = async () => {
    const res = await POST(new NextRequest("http://localhost:3000/api/mcp/files", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ key: KEY }) }));
    return [res.status, (await res.json()).error];
  };
  assert.deepEqual(await send(), [500, "Allpage could not keep this file because of an internal error."]);
  answer = missing;
  assert.match(String((await send())[1]), /^Nothing was uploaded under this key/);
});

test("opening a file or a picture tells one that is gone from one the store did not give", HANGS, async () => {
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
  const { signImageToken } = await import("./pages/image-url");
  const file = await newFile("knowledge"), deck = await newDeck("page");
  await db.insert(pageImages).values({ id: "img", orgId: "org", deckId: deck, key: "org/page-images/img", mime: "image/png", source: "upload" });
  const token = await signImageToken("img", Date.now() + 60_000);
  const statuses = async () => {
    const { value } = await actAs("a", async () => (await import("../app/api/files/[id]/route")).GET(new Request("http://localhost:3000/api"), params({ id: file.id })));
    return [value!.status, (await (await import("../app/api/pages/img/[token]/route")).GET(new Request("http://localhost:3000/api"), params({ token }))).status];
  };
  assert.deepEqual(await statuses(), [503, 503]);
  assert.equal(logs.filter((l) => /^\[webdeck\] (failed|page image) .*TimeoutError/.test(l)).length, 2, logs.join("\n"));
  answer = missing;
  assert.deepEqual(await statuses(), [410, 404]);
});

test("deleting a project does not wait for the store once for every file", HANGS, async () => {
  speed = SLOWER;
  const { deleteSpaceDeck } = await import("./slides/delete");
  const deck = await newDeck("page"), file = await newFile("report");
  await db.insert(deckSources).values({ deckId: deck, fileId: file.id });
  await db.insert(pageImages).values(Array.from({ length: 8 }, (_, i) => ({ id: `i${i}`, orgId: "org", deckId: deck, key: `org/page-images/i${i}`, mime: "image/png", source: "upload" as const })));
  assert.ok(await seconds(() => deleteSpaceDeck("org", deck)) < 10 + 25);
  assert.equal((await db.select().from(decks).where(eq(decks.id, deck))).length, 0);
  assert.equal(new Set(asked).size, 9, "every file was asked for");
  assert.equal(logs.filter((l) => /^\[webdeck\] delete stored file /.test(l)).length, 9);
});

const hundreds = Array.from({ length: 300 }, (_, i) => `org/page-images/${i}`);
const kept = () => logs.filter((l) => l.startsWith("[webdeck] delete stored file ")).length;
const deleteAll = async (keys: string[]) => (await import("./slides/delete")).deleteStored({ deck: "d" }, keys);
const goneAfter = (s: number): Answer => async (req, res) => { req.resume(); await sleep((s * 1000) / speed); res.writeHead(204).end(); };

test("the hundreds of pictures of a project are all deleted over a few connections, and none stays open", { timeout: 30_000 }, async () => {
  speed = 1; // this machine's own speed is what could use up the limits
  answer = goneAfter(0.1);
  await seconds(() => deleteAll(hundreds));
  assert.deepEqual([new Set(asked).size, kept()], [300, 0]);
  assert.ok(most <= 10, `${most} at once`);
});

test("a store that does not answer is given up for hundreds of files as soon as for a few", HANGS, async () => {
  speed = SLOWER;
  assert.ok(await seconds(() => deleteAll(hundreds)) < 10 + 25);
  assert.equal(kept(), 300, "every file that stayed is in the log");
});

test("one file that the store does not answer for leaves the others to be deleted", HANGS, async () => {
  speed = SLOWER;
  answer = (req, res) => (req.url!.includes("/page-images/299") ? silent : goneAfter(4))(req, res);
  await seconds(() => deleteAll(hundreds.slice(-80)));
  assert.deepEqual([new Set(asked).size, kept()], [80, 1]);
});

test("a store that answers, but slowly, does not hold up the person for as long as the files last", HANGS, async () => {
  speed = SLOWER;
  answer = goneAfter(8);
  assert.ok(await seconds(() => deleteAll(hundreds)) < 60 + 25);
  assert.ok(kept() > 100 && kept() < 300, `${kept()} stayed`);
});

test("a deleted knowledge base file is reported as deleted, and what the store kept is in the log", HANGS, async () => {
  speed = SLOWER;
  const { deleteFile } = await import("../app/(admin)/knowledge/actions");
  const file = await newFile("knowledge");
  let to: URL | undefined;
  assert.ok(await seconds(async () => { ({ to } = await actAs("a", () => deleteFile("org", form({ fileId: file.id })))); }) < 10 + 25);
  assert.equal(to?.pathname, "/knowledge");
  assert.equal((await db.select().from(knowledgeFiles)).length, 0);
  assert.match(logs.join("\n"), new RegExp(`^\\[webdeck\\] delete stored file .*"file":"${file.id}"`));
});

for (const what of ["read", "stored"]) test(`a picture that cannot be ${what} before the turn's time is up stays a placeholder, and the page can still be saved`, HANGS, async () => {
  speed = SLOWER;
  const { resolveImages } = await import("./pages/images");
  const deck = await newDeck("page"), file = await newFile("report");
  const turn = new AbortController(), method = what === "read" ? "GET" : "PUT";
  let asking = 0;
  // the turn's time is up while the store is being asked
  answer = (req, res) => { if (req.method === method) { req.resume(); asking = performance.now(); return turn.abort(new DOMException("", "TimeoutError")); } res.writeHead(200, { "content-type": "image/png" }).end(Buffer.from("89504e470d0a1a0a", "hex")); };
  await db.update(knowledgeFiles).set({ mime: "image/png" }).where(eq(knowledgeFiles.id, file.id));
  const html = `<img data-wd-file="${file.id}" alt="">`;
  const r = await resolveImages({ deck: { id: deck, orgId: "org" }, userId: "a", turnId: "t", html, files: new Set([file.id]), generate: false, signal: turn.signal });
  assert.ok(asking && ((performance.now() - asking) * speed) / 1000 < 45);
  assert.deepEqual([r.html, r.failed, r.uploaded], [html, 1, 0]);
});

const WEB = fileURLToPath(new URL("..", import.meta.url));
/** What a file of ours imports from our own code, also when it does so only once it runs. Types are not code. */
function imports(file: string): string[] {
  const code = readFileSync(file, "utf8");
  return [...code.matchAll(/^(?:import|export)\s(?!type\b)[^;]*?from\s*"([^"]+)"|\bimport\("([^"]+)"\)/gm)].map((m) => m[1] ?? m[2]).filter((s) => /^(@\/|\.)/.test(s))
    .map((s) => (s.startsWith("@/") ? join(WEB, s.slice(2)) : join(dirname(file), s))).flatMap((base) => [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].filter((f) => statSync(f, { throwIfNoEntry: false })?.isFile()).slice(0, 1));
}
function reaches(from: string, to: string, seen = new Set<string>()): boolean {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return imports(from).some((f) => reaches(f, to, seen));
}

test("whatever uses the store may run long enough to hear from it, read the file and still answer", () => {
  // receiving a file 60 s, reading its pictures 90 s, saving and answering 20 s
  const REST_MS = 170_000;
  const entries = readdirSync(join(WEB, "app"), { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)(route\.ts|page\.tsx|layout\.tsx)$/.test(f)).map((f) => join(WEB, "app", f)).filter((f) => reaches(f, join(WEB, "lib/storage.ts")));
  assert.ok(entries.length > 5 && storage.TRANSFER_MS > 0);
  // without a limit of its own Vercel gives a function 300 s
  const short = entries.map((f) => [relative(WEB, f), Number(readFileSync(f, "utf8").match(/export const maxDuration = (\d+)/)?.[1] ?? 300)] as const).filter(([, s]) => s * 1000 < storage.TRANSFER_MS + REST_MS);
  assert.deepEqual(short, []);
});
