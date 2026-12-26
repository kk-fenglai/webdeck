import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const DRIZZLE = new URL("../../drizzle/", import.meta.url);
type Entry = { idx: number; when: number; tag: string };

// drizzle runs only what is later than the latest migration a database already has: an earlier one is left out for good, without an error
test("every migration is later than the one before it, and each has its file", () => {
  const { entries } = JSON.parse(readFileSync(new URL("meta/_journal.json", DRIZZLE), "utf8")) as { entries: Entry[] };
  for (const [i, { idx, when, tag }] of entries.entries()) {
    assert.equal(idx, i, tag);
    assert.ok(i === 0 || when > entries[i - 1].when, `${tag} is not later than ${entries[i - 1]?.tag}: generate it again on the latest main`);
  }
  assert.deepEqual(readdirSync(DRIZZLE).filter((f) => f.endsWith(".sql")).sort(), entries.map((e) => `${e.tag}.sql`));
});
