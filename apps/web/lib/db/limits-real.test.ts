// The limits of a transaction where the others really wait: at a lock, on a server that goes on with a statement nobody waits for.
import { migrated, skip } from "./real-postgres";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import { CommitUnknown, sqlState } from "@/lib/errors";
import { withTransaction } from "./index";

/** Runs `run` on a connection of its own, beside the site's. */
async function beside<T>(run: (eye: Client) => Promise<T>): Promise<T> {
  const eye = new Client({ connectionString: process.env.DATABASE_URL });
  await eye.connect();
  try { return await run(eye); } finally { await eye.end(); }
}
const rows = (query: string) => beside(async (eye) => (await eye.query(query)).rows);
if (!skip) before(async () => {
  await migrated();
  await rows("create table kept (tag text, n int)");
  await rows("insert into kept values ('row', 0)");
});
const add = (ms: number) => withTransaction((tx) => tx.execute(sql`update kept set n = n + 1 where tag = 'row'`), ms);

test("at a locked row some give up and some wait on: once it is free, only those who waited on are in it", { skip }, async () => {
  const told = await beside(async (eye) => {
    await eye.query("begin");
    await eye.query("update kept set n = 100 where tag = 'row'");
    const all = Promise.allSettled([500, 20_000, 500, 20_000, 20_000].map(add));
    await sleep(1200);
    await eye.query("commit");
    return all;
  });
  assert.deepEqual(told.map((r) => (r.status === "fulfilled" ? "saved" : (r.reason as Error).name)), ["DatabaseTimeout", "saved", "DatabaseTimeout", "saved", "saved"]);
  assert.deepEqual(await rows("select n from kept where tag = 'row'"), [{ n: 103 }]);
});

test("a statement that runs on after the limit leaves nothing, and no session stays in a transaction", { skip }, async () => {
  await assert.rejects(withTransaction(async (tx) => { await tx.execute(sql`insert into kept values ('running', 1)`); await tx.execute(sql`select pg_sleep(1)`); }, 300), { name: "DatabaseTimeout" });
  await sleep(1200);
  assert.deepEqual(await rows("select 1 from kept where tag = 'running'"), []);
  assert.deepEqual(await rows("select 1 from pg_stat_activity where datname = current_database() and state like '%in transaction%'"), []);
});

test("a statement the server stopped is a failure that is certain, and its transaction is undone", { skip }, async () => {
  const run = withTransaction(async (tx) => {
    assert.equal((await tx.execute<{ statement_timeout: string }>(sql`show statement_timeout`)).rows[0].statement_timeout, "20s");
    await tx.execute(sql`insert into kept values ('stopped', 1)`);
    await tx.execute(sql`set local statement_timeout = 200`);
    await tx.execute(sql`select pg_sleep(5)`);
  });
  await assert.rejects(run, (e) => sqlState(e) === "57014" && !(e instanceof CommitUnknown));
  assert.deepEqual(await rows("select 1 from kept where tag = 'stopped'"), []);
});
