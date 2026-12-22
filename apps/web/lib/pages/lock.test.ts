import test from "node:test";
import assert from "node:assert/strict";
import { heldForMs, LOCK_TTL_MS, lockState, lockView } from "./lock";

const now = new Date("2026-12-12T10:00:00Z");
const later = new Date(now.getTime() + 60_000);
const earlier = new Date(now.getTime() - 60_000);

test("free when nobody holds the lock", () => {
  assert.equal(lockState({ lockedBy: null, lockedUntil: null }, "me", now), "free");
});

test("free when the hold has expired, even for another user", () => {
  assert.equal(lockState({ lockedBy: "other", lockedUntil: earlier }, "me", now), "free");
});

test("expiry is exclusive of the deadline itself", () => {
  assert.equal(lockState({ lockedBy: "other", lockedUntil: now }, "me", now), "free");
});

test("mine when held by me and unexpired", () => {
  assert.equal(lockState({ lockedBy: "me", lockedUntil: later }, "me", now), "mine");
});

test("held by someone else while unexpired", () => {
  assert.deepEqual(lockState({ lockedBy: "other", lockedUntil: later }, "me", now), { heldBy: "other" });
});

test("the time a lock has been held counts from when it was taken", () => {
  const taken = now;
  const until = new Date(taken.getTime() + LOCK_TTL_MS);
  assert.equal(heldForMs(until, taken), 0);
  assert.equal(heldForMs(until, new Date(taken.getTime() + 42_000)), 42_000);
  assert.equal(heldForMs(until, new Date(taken.getTime() - 500)), 0); // another server's clock runs behind
});

test("the view of a held lock says how long the turn has run, and a free one does not", async () => {
  const deck = { id: "d", lockedBy: "me", lockedUntil: new Date(Date.now() - 42_000 + LOCK_TTL_MS), currentVersionId: "v1" };
  const view = await lockView(deck, "me");
  assert.equal(view.state, "mine");
  assert.ok(view.elapsedMs! >= 42_000 && view.elapsedMs! < 43_000);
  assert.deepEqual(await lockView({ ...deck, lockedUntil: new Date(Date.now() - 1) }, "me"), { state: "free", versionId: "v1" });
});
