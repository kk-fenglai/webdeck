// Imported first by tests that run real queries: an empty Postgres in this process, with every migration applied.
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Db } from "@/lib/db";
import * as schema from "./schema";

process.env.DATABASE_URL = "postgres://unused.invalid/none";
const pg = drizzle(new PGlite(), { schema });
globalThis.__webdeck_db = pg as unknown as Db;

export const migrated = () => migrate(pg, { migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)) });
