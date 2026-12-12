import * as schema from "./schema";
import type { NeonHttpDatabase } from "drizzle-orm/neon-http";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { NeonDatabase } from "drizzle-orm/neon-serverless";
import { isNeonUrl } from "./driver";

export type Db = NeonHttpDatabase<typeof schema> | NodePgDatabase<typeof schema>;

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
    return drizzle(neon(url!), { schema });
  }
  // Any other Postgres (local dev, Aliyun RDS, self-hosted): node-postgres
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pool } = require("pg") as typeof import("pg");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require("drizzle-orm/node-postgres") as typeof import("drizzle-orm/node-postgres");
  return drizzle(new Pool({ connectionString: url, max: 5 }), { schema });
}

export const db: Db = globalThis.__webdeck_db ?? (globalThis.__webdeck_db = create());
export { schema };

type NodePgTx = Parameters<Parameters<NodePgDatabase<typeof schema>["transaction"]>[0]>[0];
type NeonTx = Parameters<Parameters<NeonDatabase<typeof schema>["transaction"]>[0]>[0];
/** An open transaction, whichever driver runs it. */
export type Tx = NodePgTx | NeonTx;

/**
 * Runs fn in a database transaction. neon-http cannot do transactions, so on Neon the transaction runs on a
 * short-lived neon-serverless (WebSocket) pool, closed afterwards; elsewhere it uses the node-postgres db.
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!isNeonUrl(url!)) return (db as NodePgDatabase<typeof schema>).transaction(fn);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pool } = require("@neondatabase/serverless") as typeof import("@neondatabase/serverless");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require("drizzle-orm/neon-serverless") as typeof import("drizzle-orm/neon-serverless");
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    return await drizzle(pool, { schema }).transaction(fn);
  } finally {
    await pool.end();
  }
}
