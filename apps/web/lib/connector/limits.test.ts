import test from "node:test";
import assert from "node:assert/strict";
import { filesNotYours, GENERATIONS_PER_HOUR, INTERRUPTED, MAX_ATTEMPTS, oneAtATime, rateLimit, RESUME_WITHIN_MS, resumable, retryWhen, TURN_INTERRUPTED, turnState } from "./limits";

const HOUR = 60 * 60_000;

test("a token starts twenty generations in an hour, and the twenty-first is told when to come back", () => {
  const perHour = rateLimit(GENERATIONS_PER_HOUR, HOUR);
  const t0 = Date.UTC(2026, 10, 28, 9, 0);
  for (let i = 0; i < 20; i++) assert.deepEqual(perHour("token-a", t0 + i * 60_000), { ok: true }, `generation ${i + 1}`);
  const refused = perHour("token-a", t0 + 30 * 60_000);
  assert.deepEqual(refused, { ok: false, retryAt: t0 + HOUR }, "an hour after the first of the twenty");
  assert.equal(retryWhen(t0 + HOUR, t0 + 30 * 60_000), "at 10:00 UTC (in 30 minutes)");
  assert.deepEqual(perHour("token-b", t0 + 30 * 60_000), { ok: true }, "another token has its own count");
});
test("the hour slides: one generation is free again as soon as the oldest is an hour old, and a refusal uses nothing up", () => {
  const perHour = rateLimit(GENERATIONS_PER_HOUR, HOUR);
  for (let i = 0; i < 20; i++) perHour("t", i * 60_000);
  for (let i = 0; i < 5; i++) assert.equal(perHour("t", HOUR - 1).ok, false);
  assert.equal(perHour("t", HOUR).ok, true, "the first one is an hour old");
  assert.deepEqual(perHour("t", HOUR), { ok: false, retryAt: HOUR + 60_000 }, "the next frees up a minute later");
});
test("a wait of under a minute is still told as one minute", () => {
  assert.equal(retryWhen(Date.UTC(2026, 0, 1, 0, 5, 20), Date.UTC(2026, 0, 1, 0, 5, 0)), "at 00:05 UTC (in 1 minute)");
});

const turn = (o: Partial<Parameters<typeof turnState>[0]>) => turnState({ lastRole: "user", running: false, failure: null, attempts: 1, ...o });

test("a page with no conversation, or whose last turn was answered, is ready", () => {
  assert.deepEqual(turn({ lastRole: null }), { status: "ready" });
  assert.deepEqual(turn({ lastRole: "assistant", attempts: 2 }), { status: "ready" });
});
test("an unanswered instruction is generating while someone holds the page", () => {
  assert.deepEqual(turn({ running: true }), { status: "generating" });
  assert.deepEqual(turn({ running: true, attempts: 2 }), { status: "generating" });
});
test("an unanswered instruction nobody is writing has failed, with the logged reason, and is not retried", () => {
  assert.deepEqual(turn({ failure: "连接 DeepSeek API 失败" }), { status: "failed", error: "连接 DeepSeek API 失败" });
});
test("a generation cut off by a restart, with nothing logged, is resumed once and then reads as failed", () => {
  assert.deepEqual(turn({ attempts: 1 }), { status: "resume" });
  assert.deepEqual(turn({ attempts: MAX_ATTEMPTS }), { status: "failed", error: INTERRUPTED });
  assert.match(INTERRUPTED, /Call generate_page again/);
});
test("an interrupted generation is resumed only soon after it started, and never over something saved since", () => {
  const startedAt = new Date(Date.UTC(2026, 0, 1));
  const after = (ms: number) => new Date(startedAt.getTime() + ms);
  assert.equal(resumable({ startedAt, now: after(6 * 60_000), saved: false }), true);
  assert.equal(resumable({ startedAt, now: after(6 * 60_000), saved: true }), false, "the user or update_page saved the page meanwhile");
  assert.equal(resumable({ startedAt, now: after(RESUME_WITHIN_MS), saved: false }), false, "a read_page days later does not start the old instruction");
});
test("a studio turn cut off by a restart has no request to resume from, so it reads as failed", () => {
  assert.deepEqual(turn({ attempts: 0 }), { status: "failed", error: TURN_INTERRUPTED });
});

const file = (id: string, over: Partial<{ orgId: string; uploadedBy: string | null; purpose: "knowledge" | "report"; status: string }> = {}) => // kind-audit:ok
  ({ id, orgId: "org-1", uploadedBy: "me", purpose: "report" as const, status: "uploaded", ...over }); // kind-audit:ok
const me = { orgId: "org-1", userId: "me" };

test("my own uploads can be used", () => {
  assert.deepEqual(filesNotYours(["a", "b"], [file("a"), file("b")], me), []);
});
test("another member's file, another company's file, a knowledge-base file and an unknown id are all refused alike", () => {
  const rows = [file("mine"), file("colleague", { uploadedBy: "someone-else" }), file("other-org", { orgId: "org-2" }), file("kb", { purpose: "knowledge" }), file("nobody", { uploadedBy: null })];
  assert.deepEqual(filesNotYours(["mine", "colleague", "other-org", "kb", "nobody", "no-such-id"], rows, me), ["colleague", "other-org", "kb", "nobody", "no-such-id"]);
});

test("work asked for together runs one piece at a time, in order, and a failure does not stop the queue", async () => {
  const queue = oneAtATime();
  const log: string[] = [];
  const job = (name: string, ms: number, fail = false) => queue(async () => {
    log.push(`${name} starts`);
    await new Promise((r) => setTimeout(r, ms));
    log.push(`${name} ends`);
    if (fail) throw new Error(name);
    return name;
  });
  const results = await Promise.allSettled([job("a", 20), job("b", 1, true), job("c", 1)]);
  assert.deepEqual(log, ["a starts", "a ends", "b starts", "b ends", "c starts", "c ends"]);
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected", "fulfilled"]);
});
