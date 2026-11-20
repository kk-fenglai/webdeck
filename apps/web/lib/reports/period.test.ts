import test from "node:test";
import assert from "node:assert/strict";
import { periodFor } from "./period";

test("weekly uses ISO week", () => {
  assert.equal(periodFor("weekly", new Date("2026-11-20")), "2026-W47");
  assert.equal(periodFor("weekly", new Date("2026-12-31")), "2026-W53");
  assert.equal(periodFor("weekly", new Date("2027-01-01")), "2026-W53");
});
test("monthly", () => assert.equal(periodFor("monthly", new Date("2026-11-20")), "2026-11"));
test("quarterly", () => assert.equal(periodFor("quarterly", new Date("2026-11-20")), "2026-Q4"));
