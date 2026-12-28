import * as schema from "./schema";
import type { NeonHttpDatabase } from "drizzle-orm/neon-http";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { NeonDatabase } from "drizzle-orm/neon-serverless";
import type { Pool, PoolClient } from "pg";
import { CommitUnknown, logFailure, printWithoutContent, sqlState } from "@/lib/errors";
import { isNeonUrl, onlyReads } from "./driver";

// A failed query's error carries the SQL, its parameters and the row. Taken with require, as the drivers below are, so it is the class they throw.
// eslint-disable-next-line @typescript-eslint/no-require-imports
printWithoutContent((require("drizzle-orm") as typeof import("drizzle-orm")).DrizzleQueryError, "DrizzleQueryError");

export type Db = NeonHttpDatabase<typeof schema> | NodePgDatabase<typeof schema>;

/** The most a transaction takes, with getting a connection for it. */
const TRANSACTION_MS = 30_000;
/** The most one query takes. */
const QUERY_MS = 20_000;
/** The most it takes to get a connection from the pool, a new one or one that comes free. */
const CONNECT_MS = 10_000;

/** The database did not answer in time, and nothing was written. */
export class DatabaseTimeout extends Error {
  name = "DatabaseTimeout"; // a production build shortens class names
  code = "timeout"; // for the log, also when a query's error wraps it
}

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set — copy apps/web/.env.example to .env.local");

declare global {
  // eslint-disable-next-line no-var
  var __webdeck_db: Db | undefined;
}

function create(): Db {
  if (isNeonUrl(url!)) {
    // Neon serverless driver over HTTP: works in Node and Edge runtimes, no connection pooling to manage
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { neon } = require("@neondatabase/serverless") as typeof import("@neondatabase/serverless");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { drizzle } = require("drizzle-orm/neon-http") as typeof import("drizzle-orm/neon-http");
    const http = neon(url!);
    // Only what reads is given up: breaking off the request may leave the statement running, and a write that is called failed must not arrive later.
    const query = async (text: string, values: unknown[], options: object) => {
      if (!onlyReads(text)) return http.query(text, values, options);
      const signal = AbortSignal.timeout(QUERY_MS);
      try {
        return await http.query(text, values, { ...options, fetchOptions: { signal } });
      } catch (e) {
        throw signal.aborted ? new DatabaseTimeout("query", { cause: e }) : e;
      }
    };
    return drizzle(Object.assign((...a: Parameters<typeof http>) => http(...a), http, { query }) as typeof http, { schema });
  }
  // Any other Postgres (local dev, Aliyun RDS, self-hosted): node-postgres
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pool } = require("pg") as typeof import("pg");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require("drizzle-orm/node-postgres") as typeof import("drizzle-orm/node-postgres");
  // the server itself stops a statement that takes too long, so a write it stopped was not made
  const pool = new Pool({ connectionString: url, max: 5, connectionTimeoutMillis: CONNECT_MS, statement_timeout: QUERY_MS });
  pool.on("error", (e) => logFailure("database connection", e)); // an unused connection was lost; unheard, this would end the process
  return drizzle(pool, { schema });
}

export const db: Db = globalThis.__webdeck_db ?? (globalThis.__webdeck_db = create());
export { schema };

type NodePgTx = Parameters<Parameters<NodePgDatabase<typeof schema>["transaction"]>[0]>[0];
type NeonTx = Parameters<Parameters<NeonDatabase<typeof schema>["transaction"]>[0]>[0];
/** An open transaction, whichever driver runs it. */
export type Tx = NodePgTx | NeonTx;

/**
 * Runs fn in a database transaction on a connection of its own, for `ms` at most: then the connection is closed, which
 * undoes what fn wrote, and whatever fn still does cannot be committed. When it throws, nothing fn wrote was kept, except
 * with CommitUnknown, where the database was asked to commit and never said whether it did.
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>, ms = TRANSACTION_MS): Promise<T> {
  const line = isNeonUrl(url!) ? neonLine() : pooledLine();
  let late = false, committing = false, timer: ReturnType<typeof setTimeout> | undefined;
  const inTime = () => { if (late) throw new DatabaseTimeout("transaction"); };
  const run = async () => {
    const on = await line.open();
    inTime();
    return on.transaction(async (tx: Tx) => {
      const result = await fn(tx);
      inTime();
      committing = true;
      return result;
    });
  };
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      late = true;
      line.close(true);
      reject(new DatabaseTimeout("transaction"));
    }, ms);
  });
  try {
    const result = await Promise.race([run(), limit]);
    line.close(false);
    return result;
  } catch (e) {
    line.close(true);
    if (!committing || refusedCommit(e)) throw e;
    logFailure("commit not confirmed", e);
    throw new CommitUnknown(e);
  } finally {
    clearTimeout(timer);
  }
}

/** The server answered the commit with an error of its own, so it rolled back; a lost connection (08), a shutdown (57) and 40003 say nothing about the outcome. */
const refusedCommit = (e: unknown) => !/^(08|57|40003)/.test(sqlState(e) ?? "08");

/** One connection for one transaction. `close` can come before `open` is done, and again. `broken`: nobody may use the connection after this. */
type Line = { open(): Promise<Pick<NodePgDatabase<typeof schema>, "transaction">>; close(broken: boolean): void };
/** A connection that is lost fails the query that waits for it. It also says so by itself, which would end the process if nobody listened. */
const heard = () => {};

/** Any Postgres but Neon: from the pool of `db`, and back into it unless it is broken. */
function pooledLine(): Line {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require("drizzle-orm/node-postgres") as typeof import("drizzle-orm/node-postgres");
  let client: PoolClient | undefined, closed = false;
  return {
    async open() {
      const got = await (db as NodePgDatabase<typeof schema> & { $client: Pool }).$client.connect();
      if (closed) got.release();
      else client = got.on("error", heard);
      return drizzle(got, { schema });
    },
    close(broken) {
      closed = true;
      client?.release(broken);
      if (broken) cut(client);
      client?.off("error", heard);
      client = undefined;
    },
  };
}

/** Neon: neon-http cannot do transactions, so they get a WebSocket of their own, closed afterwards. */
function neonLine(): Line {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Client } = require("@neondatabase/serverless") as typeof import("@neondatabase/serverless");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require("drizzle-orm/neon-serverless") as typeof import("drizzle-orm/neon-serverless");
  const client = new Client({ connectionString: url }).on("error", heard);
  let closed = false;
  return {
    async open() {
      await client.connect();
      return drizzle(client, { schema }) as unknown as Awaited<ReturnType<Line["open"]>>;
    },
    close(broken) {
      if (closed) return;
      closed = true;
      // not waited for: the transaction has ended, and a connection that closes badly must neither hold up nor fail a committed one
      client.end().catch((e: unknown) => logFailure("close database connection", e));
      if (broken) cut(client);
    },
  };
}

/** Closes the connection without waiting for the other side, which may no longer be there. */
const cut = (client: object | undefined) => (client as { connection?: { stream?: { destroy(): void } } } | undefined)?.connection?.stream?.destroy();
