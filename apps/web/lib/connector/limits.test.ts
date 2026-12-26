import test from "node:test";
import assert from "node:assert/strict";
import { CALLS_PER_MINUTE, filesNotYours, INTERRUPTED, MAX_ATTEMPTS, oneAtATime, rateLimit, RESUME_WITHIN_MS, resumable, TURN_INTERRUPTED, turnState } from "./limits";

const MINUTE = 60_000;

test("a token makes sixty calls in a minute, and the next one only when the first is a minute old", () => {
  const perMinute = rateLimit(CALLS_PER_MINUTE, MINUTE);
  for (let i = 0; i < 60; i++) assert.deepEqual(perMinute("token-a", i * 100), { ok: true }, `call ${i + 1}`);
  assert.deepEqual(perMinute("token-a", 30_000), { ok: false, retryAt: MINUTE });
  assert.deepEqual(perMinute("token-b", 30_000), { ok: true }, "another token has its own count");
  assert.deepEqual(perMinute("token-a", MINUTE), { ok: true }, "a refusal uses nothing up");
  assert.deepEqual(perMinute("token-a", MINUTE), { ok: false, retryAt: MINUTE + 100 }, "the next frees up with the second");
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
