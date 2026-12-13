import test from "node:test";
import assert from "node:assert/strict";
import { lockState } from "./lock";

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
