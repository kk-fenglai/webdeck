// What a transaction does when the database goes quiet, the same for both drivers: limits.test.ts has it from node-postgres,
// limits-neon.test.ts from Neon's. Limits are short here; what they are on the site is beside withTransaction.
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { CommitUnknown } from "@/lib/errors";
import { COMMIT, type Relay } from "./relay";

const LIMIT = 400;
/** For a transaction that has to get through on a busy machine. */
const PLENTY = 8_000;
export const HANGS = { timeout: 15_000 };

/** Breaks the connections in the pool that nobody uses, so that the next one has to be opened. Neon's has no pool. */
export async function loseIdle() {
  const { $client } = (await import("@/lib/db")).db as unknown as { $client: { _idle?: { client: { connection: { stream: Duplex } } }[] } };
  for (const { client } of [...($client._idle ?? [])]) client.connection.stream.destroy();
}

export function transactionSuite(relay: Relay, { pooled, logs, ready }: { pooled: boolean; logs: string[]; ready?: Promise<unknown> }) {
  let withTransaction: typeof import("@/lib/db").withTransaction;
  before(async () => {
    await ready; // hooks at the top of a file all start at once
    ({ withTransaction } = await import("@/lib/db"));
    await withTransaction((tx) => tx.execute(sql`create table kept (tag text)`));
  });
  beforeEach(() => { relay.fault = null; logs.length = 0; });

  const write = (tx: Tx, tag: string) => tx.execute(sql`insert into kept values (${tag})`);
  /** Read by the next person, whose transaction ends well, as one that took over a connection would commit what it was left. */
  const kept = async (tag: string) => {
    relay.fault = null;
    const { rows } = await withTransaction((tx) => tx.execute(sql`select tag from kept where tag = ${tag}`), PLENTY);
    return rows.length;
  };
  /** It fails with the reason that says nothing was written, in time, and closes its connection. */
  async function givenUp(run: Promise<unknown>) {
    const from = performance.now();
    await assert.rejects(run, { name: "DatabaseTimeout" });
    assert.ok(performance.now() - from < LIMIT * 5, "it took too long");
  }
  const allClosed = async () => { for (let i = 0; relay.open && i < 100; i++) await sleep(20); assert.equal(relay.open, 0, "the connection is still there"); };

  test("a database that never answers is given up, and the connection closed", HANGS, async () => {
    await loseIdle();
    await allClosed();
    relay.fault = { how: "silent" };
    await givenUp(withTransaction((tx) => write(tx, "never"), LIMIT));
    if (!pooled) await allClosed(); // the pool closes one that is still being opened at its own limit (limits.test.ts)
    assert.equal(await kept("never"), 0);
  });

  test("a connection lost while it is being opened is a failure at once, and the work is not begun", HANGS, async () => {
    await loseIdle();
    await sleep(50);
    relay.fault = { how: "cut" };
    let begun = false;
    const run = await withTransaction(async () => { begun = true; }, PLENTY).then(() => "saved", (e: unknown) => (e instanceof CommitUnknown ? "unknown" : "failed"));
    assert.deepEqual([run, begun], ["failed", false]);
  });

  for (const how of ["silent", "halfway"] as const) test(`an answer that is ${how === "silent" ? "missing" : "cut short"}: failed, and nothing is kept, also not by whoever comes next`, HANGS, async () => {
    relay.fault = { how, on: /insert into kept/ };
    await givenUp(withTransaction((tx) => write(tx, how), LIMIT));
    assert.equal(await kept(how), 0);
  });

  for (const how of ["silent", "halfway", "cut"] as const) test(`the answer to the commit is ${{ silent: "missing", halfway: "cut short", cut: "lost with the connection" }[how]}: nobody claims that it failed`, HANGS, async () => {
    relay.fault = { how, on: COMMIT };
    await assert.rejects(withTransaction((tx) => write(tx, `commit-${how}`), LIMIT), CommitUnknown);
    assert.match(logs.join(), /commit not confirmed/);
    assert.equal(await kept(`commit-${how}`), 1, "here it was kept");
  });

  test("work that is late itself is not committed once it is done", HANGS, async () => {
    let done = false;
    await givenUp(withTransaction(async (tx) => { await write(tx, "late"); await sleep(LIMIT * 2); done = true; }, LIMIT));
    await sleep(LIMIT * 2);
    assert.ok(done);
    assert.equal(await kept("late"), 0);
  });

  test("work that ignores its errors and goes on writes nothing after the limit", HANGS, async () => {
    let refused = 0;
    await givenUp(withTransaction(async (tx) => { for (let i = 0; i < 20; i++) { await write(tx, "stubborn").catch(() => { refused++; }); await sleep(LIMIT / 8); } }, LIMIT));
    await sleep(LIMIT * 3);
    assert.ok(refused > 0);
    assert.equal(await kept("stubborn"), 0);
  });

  test("an error of the work itself comes through, and what it wrote is undone", HANGS, async () => {
    const own = new Error("own");
    await assert.rejects(withTransaction(async (tx) => { await write(tx, "own"); throw own; }, PLENTY), own);
    assert.equal(await kept("own"), 0);
  });

  test("someone who waits for another's transaction gives up without a trace, and the other one is saved", HANGS, async () => {
    let held = () => {};
    const holding = new Promise<void>((r) => { held = r; });
    const first = withTransaction(async (tx) => { await write(tx, "first"); held(); await sleep(LIMIT * 2); }, PLENTY);
    await holding;
    await givenUp(withTransaction((tx) => write(tx, "waiting"), LIMIT));
    await first;
    assert.deepEqual([await kept("first"), await kept("waiting")], [1, 0]);
  });

  test("of many who save the same thing at once, exactly those who were told so are in it", HANGS, async () => {
    await withTransaction((tx) => write(tx, "0"), PLENTY);
    const add = (i: number) => withTransaction(async (tx) => {
      const { rows: [row] } = await tx.execute<{ tag: string }>(sql`select tag from kept where tag ~ '^[0-9]+$' for update`);
      if (i === 2) await sleep(LIMIT * 2);
      await tx.execute(sql`update kept set tag = ${String(Number(row.tag) + 1)} where tag = ${row.tag}`);
    }, i % 2 ? PLENTY : LIMIT);
    const told = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => add(i)));
    const saved = told.filter((r) => r.status === "fulfilled").length;
    assert.equal(told[2].status, "rejected");
    assert.ok(saved >= 4, `${saved} were saved`);
    assert.equal(await kept(String(saved)), 1);
  });
}
