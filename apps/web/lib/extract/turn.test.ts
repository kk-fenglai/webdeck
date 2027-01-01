import test from "node:test";
import assert from "node:assert/strict";
import { inTurn, type Line } from "./turn";

test("work asked for together runs one piece at a time, in order, and a failure does not stop the line", async () => {
  const line: Line = { busy: false, waiting: [] };
  const log: string[] = [];
  const job = (name: string, ms: number, fail = false) => inTurn(line, async ({ queued }) => {
    log.push(`${name} starts${queued ? " after waiting" : ""}`);
    await new Promise((r) => setTimeout(r, ms));
    log.push(`${name} ends`);
    if (fail) throw new Error(name);
    return name;
  });
  const results = await Promise.allSettled([job("a", 20), job("b", 1, true), job("c", 1)]);
  assert.deepEqual(log, ["a starts", "a ends", "b starts after waiting", "b ends", "c starts after waiting", "c ends"]);
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected", "fulfilled"]);
  assert.deepEqual(line, { busy: false, waiting: [] });
});
