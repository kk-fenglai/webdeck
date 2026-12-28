// Temporary: the limits against a real Postgres, through node-postgres and through Neon's WebSocket driver.   real.mts pg | neon
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import type { Tx } from "../../apps/web/lib/db/index";
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { Client } = web("pg"), { sql } = web("drizzle-orm"), { neonConfig } = web("@neondatabase/serverless");
const kind = process.argv[2], table = `real_${kind}`, DIRECT = "postgres://walk:walk@127.0.0.1:5432/walk";
const { overWebSocket } = await import("../../apps/web/lib/db/relay");
if (kind === "neon") {
  const s = createServer().on("upgrade", (req, socket) => { const line = overWebSocket(req, socket), far = connect(6543, "127.0.0.1"); line.on("error", () => {}).pipe(far).on("error", () => {}).pipe(line); far.on("close", () => line.destroy()); line.on("close", () => far.destroy()); });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as { port: number }).port;
  Object.assign(neonConfig, { wsProxy: () => `127.0.0.1:${port}`, useSecureWebSocket: false, pipelineConnect: false });
  process.env.DATABASE_URL = "postgres://walk:walk@db.neon.tech/walk";
} else process.env.DATABASE_URL = "postgres://walk:walk@127.0.0.1:6543/walk";
const { withTransaction } = web("./lib/db/index.ts") as typeof import("../../apps/web/lib/db/index");
const eye = new Client({ connectionString: DIRECT });
await eye.connect();
await eye.query(`create table ${table} (tag text, n int)`);
await eye.query(`insert into ${table} values ('row', 0)`);
let failed = 0;
const check = (what: string, ok: boolean, more?: unknown) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${kind}: ${what}`, ok ? "" : more); };
const line = (how: string) => fetch(`http://127.0.0.1:6544/${how}`);
const T = sql.raw(table);
const add = (tag: string, ms?: number, then?: (tx: Tx) => Promise<unknown>) => withTransaction(async (tx) => { await tx.execute(sql`insert into ${T} values (${tag}, 1)`); await then?.(tx); }, ms);
const has = async (tag: string) => (await eye.query(`select 1 from ${table} where tag = $1`, [tag])).rowCount as number;
const how = async (run: Promise<unknown>) => { const from = Date.now(); const e = await run.then(() => null, (x) => x ?? {}); return { name: e ? e.name ?? e.constructor.name : "fine", code: e?.cause?.code ?? e?.code, ms: Date.now() - from }; };

// waiting for a row that another transaction holds: gives up, and leaves nothing once the row is free
const holder = new Client({ connectionString: DIRECT });
await holder.connect();
await holder.query("begin"); await holder.query(`update ${table} set n = 100 where tag = 'row'`);
const waiter = await how(withTransaction((tx) => tx.execute(sql`update ${T} set n = n + 1 where tag = 'row'`), 1000));
check("a waiter at a locked row gives up after its second", waiter.name === "DatabaseTimeout" && waiter.ms < 2500, waiter);
await holder.query("commit");
await sleep(500);
check("and changed nothing once the row was free", (await eye.query(`select n from ${table} where tag = 'row'`)).rows[0].n === 100);
check("no connection is left in a transaction", (await eye.query("select 1 from pg_stat_activity where state like 'idle in transaction%' and pid <> pg_backend_pid()")).rowCount === 0);

// a statement that is still running when we give up
const running = await how(add("running", 800, (tx) => tx.execute(sql`select pg_sleep(3)`)));
check("a statement that runs too long is given up", running.name === "DatabaseTimeout", running);
await sleep(3000);
check("and nothing of its transaction is kept after it ran on", !(await has("running")));

for (const [mode, name, kept] of [["cut", "CommitUnknown", 1], ["drop", "CommitUnknown", 0]] as const) {
  await line(mode);
  const r = await how(add(mode, 3000));
  await line("ok");
  check(`${mode} at the commit: nobody claims to know`, r.name === name, r);
  await sleep(200);
  check(`${mode}: here it was ${kept ? "" : "not "}kept`, (await has(mode)) === kept);
}
await line("silent");
const silent = await how(add("silent", 800));
await line("ok");
check("a silent server is given up", silent.name === "DatabaseTimeout" && silent.ms < 2000, silent);
await line("refuse");
const refused = await how(add("refused", 3000));
await line("ok");
check("a server that is not there fails at once, as a failure", !["fine", "CommitUnknown"].includes(refused.name) && refused.ms < 1500, refused);

// twelve at once on one row, some of them impatient: the number is how many were told that they are in
await eye.query(`update ${table} set n = 0 where tag = 'row'`);
const told = await Promise.all(Array.from({ length: 12 }, (_, i) => how(withTransaction(async (tx) => { await tx.execute(sql`select n from ${T} where tag = 'row' for update`); await sleep(150); await tx.execute(sql`update ${T} set n = n + 1 where tag = 'row'`); }, i % 3 ? 20_000 : 500))));
const fine = told.filter((r) => r.name === "fine").length, n = (await eye.query(`select n from ${table} where tag = 'row'`)).rows[0].n;
check(`of 12 at once ${fine} were told it is saved, and ${n} are`, fine === n && fine >= 8, told);

// the limits of the site itself
const [long, own] = await Promise.all([how(add("20s", undefined, (tx) => tx.execute(sql`select pg_sleep(40)`))), how(add("30s", undefined, () => sleep(33_000)))]);
if (kind === "pg") check("the server stops a statement after 20 seconds", long.code === "57014" && long.ms > 19_000 && long.ms < 23_000, long);
else check("a statement is given up with its transaction after 30 seconds", long.name === "DatabaseTimeout" && long.ms > 29_000 && long.ms < 32_000, long);
check("a transaction is given up after 30 seconds", own.name === "DatabaseTimeout" && own.ms > 29_000 && own.ms < 32_000, own);
await sleep(4000);
check("nothing of either is kept", !(await has("20s")) && !(await has("30s")));
await add("after");
check("the next one is saved as ever", !!(await has("after")));
process.exit(failed ? 1 : 0);
