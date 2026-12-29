import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AFTER_BEGIN_MS, beginBy, RECEIVE_MS, TRANSFER_MS, UPLOAD_MS } from "./read-limits";

/** A route's maxDuration. Next takes it only as a plain number, so it cannot come from read-limits.ts. */
function timeOf(path: string): number {
  const found = readFileSync(new URL(`../../app/api/${path}/route.ts`, import.meta.url), "utf8").match(/^export const maxDuration = (\d+);/m);
  assert.ok(found, `${path}: maxDuration is not a plain number any more`);
  return Number(found[1]) * 1000;
}
const WAYS = { "slides/[id]/files": ["stored"], knowledge: ["stored"], "connect/files": ["stored"], "mcp/files": ["stored", "sent"] } as const;

test("a request that begins to read at the last moment still has the time for all that follows", () => {
  for (const [path, ways] of Object.entries(WAYS)) for (const how of ways) {
    assert.equal(timeOf(path), UPLOAD_MS, path);
    assert.ok(beginBy(0, how).by + AFTER_BEGIN_MS[how] <= timeOf(path), `${path}, ${how}`);
  }
});

test("a file that took all the time it may to arrive can still be read, and one from the store can wait another minute", () => {
  assert.ok(RECEIVE_MS <= beginBy(0, "sent").by, `${RECEIVE_MS} > ${beginBy(0, "sent").by}`);
  assert.ok(TRANSFER_MS + 60_000 <= beginBy(0, "stored").by, `${TRANSFER_MS} + a minute > ${beginBy(0, "stored").by}`);
});
