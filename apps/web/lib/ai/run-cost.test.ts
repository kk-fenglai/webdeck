// What a page's AI calls send again, what they cost and how many pictures a page gets. A stand-in for OpenRouter answers.
import { migrated } from "../db/test-db";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { desc } from "drizzle-orm";
import { db } from "../db";
import { generations } from "../db/schema";

for (const name of ["OPENAI_BASE_URL", "OPENAI_MODEL", "OPENAI_IMAGE_MODEL", "WEBDECK_AI_MOCK"]) delete process.env[name];
process.env.OPENAI_API_KEY = "fake-key";

type Sent = { messages: { role: string; content: string | { text: string; cache_control?: object }[] }[]; session_id?: string; stream?: boolean };
let sent: Sent[] = [];
const USAGE = { prompt_tokens: 21_000, completion_tokens: 1200, prompt_tokens_details: { cached_tokens: 20_000, cache_write_tokens: 500 }, cost: 0.0152504 };
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(String(init!.body)) as Sent;
  sent.push(body);
  const answer = JSON.stringify({ mode: "patch", edits: [], replyLang: "en", reply: "ok" });
  if (!body.stream) return Response.json({ choices: [{ finish_reason: "stop", message: { content: answer } }], usage: USAGE });
  return new Response([{ choices: [{ delta: { content: "<html>" } }] }, { choices: [], usage: USAGE }].map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
};

let page: typeof import("./page");
let client: typeof import("./client");
before(async () => {
  await migrated();
  [page, client] = await Promise.all([import("./page"), import("./client")]);
});
beforeEach(async () => { sent = []; await db.delete(generations); });

const turn = (message: string) => ({
  message, reply: { earlier: [`before ${message}`], uiLang: "en" as const }, author: { kind: "company" as const, name: "Kaiyue" }, knowledge: { cards: [], omitted: 0 } as never,
  attachments: [{ id: "f", name: "report.pdf", text: "Revenue rose by 12%.", isImage: false }], signal: new AbortController().signal,
});
const text = (content: Sent["messages"][number]["content"]) => (typeof content === "string" ? content : content.map((c) => c.text).join(""));

test("two edits of a page send the rules and the files as the same marked beginning, to the same provider", async () => {
  const edits = [{ ...turn("bigger title"), html: "<html>1</html>", pageId: "deck-1" }, { ...turn("blue title"), html: "<html>2</html>", pageId: "deck-1" }];
  for (const o of edits) await page.editPage(o);
  const [a, b] = sent.map(({ messages: [system, user] }) => ({ system: system.content, user: user.content as { text: string; cache_control?: object }[] }));
  assert.equal(a.system, b.system);
  assert.deepEqual(a.user[0], b.user[0]);
  assert.deepEqual(a.user[0].cache_control, { type: "ephemeral" });
  assert.match(a.user[0].text, /Revenue rose by 12%/);
  assert.doesNotMatch(a.user[0].text, /<html>|title/);
  assert.equal(a.user[1].cache_control, undefined);
  assert.deepEqual(sent.map((s) => s.session_id), ["deck-1", "deck-1"]);
  assert.equal(text(a.user), page.pageUserMessage(edits[0]), "marking changes nothing the model reads");
});

test("a draft and a rewrite, which nothing repeats, do not pay for storing", async () => {
  for await (const part of page.draftPage(turn("a page"))) void part;
  for await (const part of page.rewritePage({ ...turn("a new style"), html: "<html></html>" })) void part;
  assert.equal(sent.length, 2);
  assert.doesNotMatch(JSON.stringify(sent), /cache_control|session_id/);
});

test("a run keeps what was read from the cache, stored in it and paid, for one answer and for a streamed one", async () => {
  const used = { input_tokens: 21_000, output_tokens: 1200, cache_read_tokens: 20_000, cache_write_tokens: 500, cost_micros: 15_250 };
  const { usage } = await page.editPage({ ...turn("x"), html: "<html></html>", pageId: "d" });
  assert.deepEqual(usage, used);
  const parts = [];
  for await (const part of page.draftPage(turn("a page"))) parts.push(part);
  assert.deepEqual((parts.at(-1) as { usage: object }).usage, used);
  const run = { orgId: "o", kind: "page" as const, input: {}, durationMs: 1, status: "ok" as const };
  await client.logRun({ ...run, usage });
  const [row] = await db.select().from(generations);
  assert.deepEqual([row.inputTokens, row.outputTokens, row.cacheReadTokens, row.cacheWriteTokens, row.costMicros], [21_000, 1200, 20_000, 500, 15_250]);
  await client.logRun({ ...run, usage: client.usageOf({ prompt_tokens: 5, completion_tokens: 6, total_tokens: 11 }) });
  const other = (await db.select().from(generations).orderBy(desc(generations.createdAt))).find((r) => r.inputTokens === 5)!;
  assert.deepEqual([other.cacheReadTokens, other.costMicros], [null, null], "not known is not zero");
});

test("the uses of several calls add up, and an unknown part does not hide a known one", () => {
  const a = { input_tokens: 1, output_tokens: 2, cost_micros: 3 }, b = { input_tokens: 10, output_tokens: 20, cache_read_tokens: 4 };
  assert.deepEqual(client.addUsage(a, b), { input_tokens: 11, output_tokens: 22, cache_read_tokens: 4, cache_write_tokens: undefined, cost_micros: 3 });
  assert.equal(client.addUsage(null, a), a);
  assert.equal(client.addUsage(null, null), null);
});

test("a page's drawn pictures are counted from the run log: this page's, really drawn", async () => {
  const { resolveImages, MAX_IMAGES_PER_PAGE } = await import("../pages/images");
  const drawn = (n: number, over: Partial<typeof generations.$inferInsert> = {}) => db.insert(generations).values(Array.from({ length: n }, () => ({ orgId: "o", deckId: "d", kind: "image" as const, model: "m", status: "ok" as const, ...over })));
  const left = async () => {
    const { leftover, over } = await resolveImages({ html: '<img data-wd-gen="a cat" data-wd-aspect="4:3" alt="">', deck: { id: "d", orgId: "o" }, userId: "u", turnId: "t", files: new Set(), generate: false, signal: new AbortController().signal });
    return { leftover, over };
  };
  await drawn(MAX_IMAGES_PER_PAGE - 1);
  await drawn(5, { deckId: "another" }); await drawn(5, { status: "failed" }); await drawn(5, { model: "mock" }); await drawn(5, { kind: "page" });
  assert.deepEqual(await left(), { leftover: 1, over: 0 });
  await drawn(1);
  assert.deepEqual(await left(), { leftover: 0, over: 1 });
  assert.equal(sent.length, 0);
});
