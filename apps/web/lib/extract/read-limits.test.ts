import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AROUND_MS, PICTURES_MS, READ_LIMITS } from "./read-limits";

const route = (path: string) => readFileSync(new URL(`../../app/api/${path}/route.ts`, import.meta.url), "utf8");
/** A constant as the file has it. Next takes maxDuration only as a plain number, so the numbers cannot come from one place. */
function numberIn(source: string, name: string): number {
  const found = source.match(new RegExp(`^(?:export )?const ${name} = ([\\d_]+);`, "m"));
  assert.ok(found, `${name} is not a plain number any more`);
  return Number(found[1].replaceAll("_", ""));
}

test("waiting, reading and looking at the pictures fit in the time an upload request has, with room for what comes before and after", () => {
  const reading = READ_LIMITS.waitMs + READ_LIMITS.readMs + PICTURES_MS;
  for (const path of ["slides/[id]/files", "mcp/files", "knowledge"]) {
    const has = numberIn(route(path), "maxDuration") * 1000;
    assert.ok(reading + AROUND_MS <= has, `${path}: ${reading + AROUND_MS} ms do not fit in ${has}`);
  }
  assert.ok(numberIn(route("mcp/files"), "RECEIVE_MS") < AROUND_MS, "receiving a file leaves time to store it");
});
