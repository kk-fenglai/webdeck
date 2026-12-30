import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sha256, versionAfter } from "./version-id";

test("the hash that also runs in a browser without https is SHA-256", () => {
  const texts = [...Array.from({ length: 200 }, (_, n) => "a".repeat(n)), "10\u00a0% 活动 🎉", "x".repeat(100_000)];
  for (const text of texts) assert.equal(sha256(text), createHash("sha256").update(text).digest("hex"), `${text.length} characters`);
});

test("another base, place, old text, new text or page gives another id", () => {
  const change = { base: "v1", run: 1, was: "10%", text: "11%" };
  const ids = [versionAfter(change, "m"), versionAfter(change, "n"), ...[{ base: "v2" }, { run: 2 }, { was: "12%" }, { text: "12%" }, { was: "10%11%", text: "" }].map((other) => versionAfter({ ...change, ...other }, "m"))];
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(versionAfter({ ...change }, "m"), ids[0]);
});
