import test from "node:test";
import assert from "node:assert/strict";
import { periodFor, recentPeriods } from "./period";

test("weekly uses ISO week", () => {
  assert.equal(periodFor("weekly", new Date("2026-11-20")), "2026-W47");
  assert.equal(periodFor("weekly", new Date("2026-12-31")), "2026-W53");
  assert.equal(periodFor("weekly", new Date("2027-01-01")), "2026-W53");
});
test("monthly", () => assert.equal(periodFor("monthly", new Date("2026-11-20")), "2026-11"));
test("quarterly", () => assert.equal(periodFor("quarterly", new Date("2026-11-20")), "2026-Q4"));
test("recent periods step back across year ends", () => {
  assert.deepEqual(recentPeriods("weekly", new Date("2027-01-06"), 3), ["2027-W01", "2026-W53", "2026-W52"]);
  assert.deepEqual(recentPeriods("monthly", new Date("2026-02-28"), 3), ["2026-02", "2026-01", "2025-12"]);
  assert.deepEqual(recentPeriods("quarterly", new Date("2026-02-01"), 2), ["2026-Q1", "2025-Q4"]);
});
