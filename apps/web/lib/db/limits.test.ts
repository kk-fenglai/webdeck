import { relay } from "./test-db";
import test, { beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { sql } from "drizzle-orm";
import type { Pool, PoolClient } from "pg";
import { db, withTransaction } from "./index";
import { HANGS, loseIdle, transactionSuite } from "./limits-suite";

const logs: string[] = [];
beforeEach(() => { mock.method(console, "error", (...line: unknown[]) => { logs.push(line.join(" ")); }); });
transactionSuite(relay, { pooled: true, logs });
const pool = (db as unknown as { $client: Pool }).$client;
const one = () => db.execute(sql`select 1 as n`);

test("a connection that was given up is closed and never handed on, and a good one is used again", HANGS, async () => {
  const handedOut: PoolClient[] = [];
  const see = (client: PoolClient) => { handedOut.push(client); };
  pool.on("acquire", see);
  try {
    await withTransaction((tx) => tx.execute(sql`select 1`));
    await one();
    assert.equal(handedOut[1], handedOut[0], "a good one is used again");
    relay.fault = { how: "silent", on: /select 'stuck'/ };
    await assert.rejects(withTransaction((tx) => tx.execute(sql`select 'stuck'`), 300), { name: "DatabaseTimeout" });
    relay.fault = null;
    const stuck = handedOut.pop()!;
    assert.ok((stuck as unknown as { connection: { stream: { destroyed: boolean } } }).connection.stream.destroyed);
    handedOut.length = 0;
    // more at once than there are unused ones, so every one that can be had is handed out
    await Promise.all(Array.from({ length: 10 }, () => withTransaction((tx) => tx.execute(sql`select 1`))));
    assert.ok(handedOut.length >= 10 && !handedOut.includes(stuck));
  } finally { pool.off("acquire", see); }
});

test("whoever waits for a connection while all are taken gives up, does nothing when one comes free later, and leaves it to the next", HANGS, async () => {
  const taken = await Promise.all(Array.from({ length: 5 }, () => pool.connect()));
  let ran = false;
  await assert.rejects(withTransaction(async () => { ran = true; }, 200), { name: "DatabaseTimeout" });
  taken.forEach((client) => client.release());
  await sleep(100);
  assert.ok(!ran);
  assert.deepEqual([pool.waitingCount, pool.idleCount], [0, pool.totalCount]);
});

test("the server is told to stop a statement after 20 seconds", HANGS, async () => {
  await one();
  assert.ok(relay.opened.length);
  for (const asked of relay.opened) assert.equal(asked.statement_timeout, "20000");
});

test("a connection that does not come about is given up after 10 seconds", HANGS, async () => {
  await loseIdle();
  await sleep(50);
  const before = relay.open; // one from the first test may still be waiting for its own ten seconds
  relay.fault = { how: "silent" };
  const real = setTimeout, waits: number[] = [];
  mock.method(globalThis, "setTimeout", (run: () => void, ms = 0) => { waits.push(ms); return real(run, ms / 50); });
  try { await assert.rejects(one()); } finally { mock.restoreAll(); relay.fault = null; }
  assert.ok(waits.includes(10_000));
  await sleep(50);
  assert.ok(relay.open <= before, "the connection is still there");
});

test("a connection lost while nobody uses it is only logged, and the next query gets another", HANGS, async () => {
  await one();
  relay.fault = null;
  await loseIdle();
  await sleep(100);
  assert.match(logs.join(), /database connection/);
  assert.equal((await one()).rows.length, 1);
});
