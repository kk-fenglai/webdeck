// Imported first, instead of ./test-db, by tests of what needs several connections at once: locks, and one transaction waiting
// for another. PGlite has one connection, so there nothing ever waits, and such a test would pass without the lock it is about.
//
// It runs on the server at TEST_POSTGRES_URL, in a database of its own that is dropped afterwards. check.yml starts one.
// Locally, for example: docker run --rm --memory 256m -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=test postgres:17-alpine
// and TEST_POSTGRES_URL=postgres://postgres:test@127.0.0.1:55432/postgres
import { randomBytes } from "node:crypto";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";

const server = process.env.TEST_POSTGRES_URL;
if (!server && process.env.CI) throw new Error("TEST_POSTGRES_URL is not set. These tests need a real Postgres, and a check that skips them would say nothing: see check.yml.");
/** Why the tests are left out here, for the option `skip`. Never on GitHub: there a missing server is an error. */
export const skip = server ? false : "needs a real Postgres: set TEST_POSTGRES_URL (lib/db/real-postgres.ts says how)";

const name = `test_${randomBytes(6).toString("hex")}`, url = new URL(server ?? "postgres://unused.invalid/none");
/** Runs `run` on a connection to the server itself, outside the database of the tests. */
async function onServer(run: (on: Client) => Promise<unknown>) {
  const on = new Client({ connectionString: server });
  await on.connect();
  try { await run(on); } finally { await on.end(); }
}
url.pathname = `/${name}`;
process.env.DATABASE_URL = url.href;

let pool: Pool | undefined;
after(async () => {
  if (!pool) return;
  await Promise.all([pool.end(), (globalThis.__webdeck_db as unknown as { $client: Pool } | undefined)?.$client.end()]);
  await onServer(async (on) => {
    // a pool says it has ended before its connections are closed, and dropping the database under one would fail the test file
    const open = async () => (await on.query("select count(*)::int as n from pg_stat_activity where datname = $1", [name])).rows[0].n as number;
    for (const end = Date.now() + 10_000; (await open()) && Date.now() < end;) await new Promise((r) => setTimeout(r, 10));
    await on.query(`drop database ${name}`); // an error when something is still connected
  });
});
/** Makes the database, with every migration applied. */
export async function migrated() {
  await onServer((on) => on.query(`create database ${name}`));
  pool = new Pool({ connectionString: url.href });
  await migrate(drizzle(pool), { migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)) });
}

/**
 * Brings `many` calls to the same place at once, without counting on luck: `hold` runs in a transaction that stays open until
 * each of them waits for a lock, and only then commits. Calls that do not all come to wait are an error.
 */
export async function atOnce<T>(hold: string, values: unknown[], many: (() => Promise<T>)[]): Promise<PromiseSettledResult<T>[]> {
  const on = pool!, holder = await on.connect();
  try {
    await holder.query("begin");
    await holder.query(hold, values);
    const all = Promise.allSettled(many.map((call) => call()));
    const waiting = async () => (await on.query("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows[0].n as number;
    for (const end = Date.now() + 10_000; (await waiting()) < many.length; await new Promise((r) => setTimeout(r, 10))) {
      if (Date.now() > end) throw new Error(`only ${await waiting()} of ${many.length} came to wait`);
    }
    await holder.query("commit");
    return await all;
  } finally {
    holder.release(true);
  }
}
