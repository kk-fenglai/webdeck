import * as schema from "./schema";
import type { NeonHttpDatabase } from "drizzle-orm/neon-http";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

export type Db = NeonHttpDatabase<typeof schema> | NodePgDatabase<typeof schema>;

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set — copy apps/web/.env.example to .env.local");

declare global {
  // eslint-disable-next-line no-var
  var __webdeck_db: Db | undefined;
}

function create(): Db {
  if (/neon\.tech|neon\.build/.test(url!)) {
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
