// Pure unit tests for queued-message persistence, cross-tab claim dedup, multi-deck/account isolation,
// and reload/reopen reconciliation helpers.
import test from "node:test";
import assert from "node:assert/strict";
import {
  isClaimedByOther,
  priorTurnOutcome,
  queuedAlreadyArrived,
  QUEUED_CLAIM_TTL_MS,
  readQueued,
  releaseClaimQueued,
  tryClaimQueued,
  writeQueued,
  type QueuedMessage,
} from "./queued-message";

function memoryStore() {
  const map = new Map<string, string>();
  const store = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  return () => store;
}

const sample = (over: Partial<QueuedMessage> = {}): QueuedMessage => ({
  id: "q1",
  message: "Next prompt",
  attachments: [{ id: "f1", name: "brief.pdf" }],
  slideIndex: 1,
  mode: "auto",
  waitForMessageId: "m1",
  waitForToken: "2026-12-31T10:05:00.000Z",
  baseUserCount: 1,
  createdAt: 1000,
  ...over,
});

test("isolates queued messages across accounts and across projects", () => {
  const store = memoryStore();
  writeQueued(store, "u1", "d1", sample());
  assert.equal(readQueued(store, "u1", "d1")?.message, "Next prompt");
  assert.equal(readQueued(store, "u2", "d1"), null);
  assert.equal(readQueued(store, "u1", "d2"), null);
});

test("cross-tab claim allows only one tab to fire a queued message within TTL", () => {
  const store = memoryStore();
  writeQueued(store, "u1", "d1", sample());

  assert.equal(tryClaimQueued(store, "u1", "d1", "q1", "tab-a", 10_000), true);
  assert.equal(tryClaimQueued(store, "u1", "d1", "q1", "tab-b", 10_500), false);
  assert.equal(isClaimedByOther(store, "u1", "d1", "q1", "tab-b", 10_500), true);
  assert.equal(isClaimedByOther(store, "u1", "d1", "q1", "tab-a", 10_500), false);

  // Another tab cannot release tab-a's claim
  releaseClaimQueued(store, "u1", "d1", "q1", "tab-b");
  assert.equal(tryClaimQueued(store, "u1", "d1", "q1", "tab-b", 11_000), false);

  // Once TTL expires (or owner releases), tab-b may claim
  assert.equal(tryClaimQueued(store, "u1", "d1", "q1", "tab-b", 10_000 + QUEUED_CLAIM_TTL_MS + 1), true);
});

test("priorTurnOutcome distinguishes succeeded (saved/answered), failed, and stopped", () => {
  const item = sample({ waitForMessageId: "m1" });
  assert.equal(
    priorTurnOutcome(
      [
        { id: "m1", role: "user", content: "Turn 1" },
        { id: "a1", role: "assistant", content: "Answer" },
      ],
      item,
    ),
    "succeeded",
  );
  assert.equal(priorTurnOutcome([{ id: "m1", role: "user", content: "Turn 1" }], item), "failed");
  assert.equal(priorTurnOutcome([], item), "stopped");
  // Review #4: after Turn 1 fails, a colleague/another tab succeeds on Turn 2 -> Turn 1 must STILL be "failed"
  assert.equal(
    priorTurnOutcome(
      [
        { id: "m1", role: "user", content: "Turn 1" },
        { id: "m2", role: "user", content: "Colleague Turn 2" },
        { id: "a2", role: "assistant", content: "Colleague Answer" },
      ],
      item,
    ),
    "failed",
  );
  // Same when waitForMessageId was not captured yet (fallback by baseUserCount)
  assert.equal(
    priorTurnOutcome(
      [
        { id: "m1", role: "user", content: "Turn 1" },
        { id: "m2", role: "user", content: "Colleague Turn 2" },
        { id: "a2", role: "assistant", content: "Colleague Answer" },
      ],
      sample({ waitForMessageId: null, baseUserCount: 0 }),
    ),
    "failed",
  );
});

test("queuedAlreadyArrived detects a message sent before reload or by another tab", () => {
  const freeLock = { state: "free" as const };
  const item = sample({
    waitForMessageId: "m1",
    inFlight: { tabId: "tab-a", afterMessageId: "a1", startedAt: 1000 },
  });
  assert.equal(
    queuedAlreadyArrived(
      [
        { id: "m1", role: "user", content: "Turn 1" },
        { id: "a1", role: "assistant", content: "Done 1" },
        { id: "m2", role: "user", content: "Next prompt" },
      ],
      item,
      freeLock,
    ),
    true,
  );
  assert.equal(
    queuedAlreadyArrived(
      [
        { id: "m1", role: "user", content: "Turn 1" },
        { id: "a1", role: "assistant", content: "Done 1" },
      ],
      item,
      freeLock,
    ),
    false,
  );
});
