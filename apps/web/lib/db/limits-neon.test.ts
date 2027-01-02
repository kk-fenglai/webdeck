// Neon's two drivers, spoken to by stand-ins in this process: its WebSocket leads to the database of ./test-db, and its
// queries over HTTP get the answers of `reply`.
import { relay } from "./test-db";
import test, { after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { neonConfig } from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import { HANGS, transactionSuite } from "./limits-suite";
import { overWebSocket } from "./relay";
import { users } from "./schema";

process.env.DATABASE_URL = "postgres://test:test@db.neon.tech/test";
const ROWS = JSON.stringify({ command: "SELECT", rowCount: 1, fields: [{ name: "id", dataTypeID: 25 }], rows: [["a"]], rowAsArray: true });
let reply: (res: ServerResponse) => unknown = (res) => res.end(ROWS);
let asked: string[] = [], open = 0;
const server = createServer(async (req, res) => {
  open++;
  res.on("close", () => { open--; });
  let body = "";
  for await (const part of req) body += part;
  asked.push(JSON.parse(body).query);
  res.setHeader("content-type", "application/json");
  await reply(res);
}).on("upgrade", (req, socket) => relay.serve(overWebSocket(req, socket)));
const ready = new Promise<void>((r) => server.listen(0, "127.0.0.1", r)).then(() => {
  const here = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(neonConfig, { fetchEndpoint: () => `http://${here}/sql`, wsProxy: () => here, useSecureWebSocket: false });
});
after(() => { server.close(); server.closeAllConnections(); });

const logs: string[] = [];
beforeEach(() => { mock.method(console, "error", (...line: unknown[]) => { logs.push(line.join(" ")); }); });
transactionSuite(relay, { pooled: false, logs, ready });

const FAST = 50;
async function fast<T>(run: (db: typeof import("./index").db) => Promise<T>): Promise<T> {
  const { db } = await import("./index");
  const real = AbortSignal.timeout.bind(AbortSignal), limits: number[] = [];
  mock.method(AbortSignal, "timeout", (ms: number) => { limits.push(ms); return real(ms / FAST); });
  asked = [];
  try { return await run(db); } finally { mock.restoreAll(); if (limits.length) assert.deepEqual([...new Set(limits)], [20_000]); }
}

for (const [how, quiet] of [["never answers", () => {}], ["stops halfway through its answer", (res: ServerResponse) => res.writeHead(200, { "content-length": 1000 }).write(ROWS.slice(0, 20))]] as const) test(`a read that the database ${how} is given up after 20 seconds, and its request broken off`, HANGS, async () => {
  reply = quiet;
  await fast(async (db) => {
    for (const read of [() => db.select({ id: users.id }).from(users), () => db.execute(sql`with x as (select 1) select * from x`)]) {
      await assert.rejects(read(), (e: Error) => (e.cause as Error).name === "DatabaseTimeout");
    }
  });
  for (let i = 0; open && i < 50; i++) await sleep(20);
  assert.equal(open, 0);
});

test("an answer in time is the rows", HANGS, async () => {
  reply = async (res) => { await sleep(50); res.end(ROWS); };
  assert.deepEqual(await fast((db) => db.select({ id: users.id }).from(users)), [{ id: "a" }]);
});

test("a write is waited for, however it is written, since nobody could say whether it arrived", HANGS, async () => {
  reply = async (res) => { await sleep((20_000 / FAST) * 2); res.end(ROWS); };
  await fast((db) => Promise.all([
    db.insert(users).values({ email: "a@example.com" }).returning(), db.update(users).set({ name: "A" }), db.delete(users),
    db.execute(sql`with gone as (delete from users returning id) select * from gone`),
    db.execute(sql`select entry_after from post_to_ledger('a', 'charge', 1, 'k', 'r', 'x')`),
  ]));
  assert.equal(asked.length, 5);
});

test("a database that refuses the connection fails at once", HANGS, async () => {
  const { db, withTransaction } = await import("./index");
  const { fetchEndpoint, wsProxy } = neonConfig;
  Object.assign(neonConfig, { fetchEndpoint: () => "http://127.0.0.1:1/sql", wsProxy: () => "127.0.0.1:1" });
  try {
    await assert.rejects(db.select().from(users), (e: Error) => (e.cause as Error).name !== "DatabaseTimeout");
    await assert.rejects(withTransaction((tx) => tx.select().from(users)), (e: Error) => e.name !== "DatabaseTimeout" && e.name !== "CommitUnknown");
  } finally { Object.assign(neonConfig, { fetchEndpoint, wsProxy }); }
});
