// Imported first by tests that run real queries: an empty Postgres in this process, with every migration applied. The site
// reaches it as it reaches any Postgres, over connections of its own (./relay).
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { relayTo } from "./relay";

const pg = new PGlite();
export const relay = relayTo(pg);
const lines = new Set<Socket>();
const server = createServer((line) => { lines.add(line.on("close", () => lines.delete(line))); relay.serve(line); });
const dir = mkdtempSync(join(tmpdir(), "db-"));
server.listen(join(dir, ".s.PGSQL.5432")).unref();
process.env.DATABASE_URL = `postgres://test:test@localhost/test?host=${encodeURIComponent(dir)}`;
after(() => { for (const line of lines) line.destroy(); server.close(); rmSync(dir, { recursive: true, force: true }); });

/** For a test that set the clock ahead: the database keeps a timer that would wait for that time. */
export const closeDatabase = () => pg.close();
export const migrated = () => migrate(drizzle(pg), { migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)) });

/**
 * Ends the database. A test that moves the clock ahead has to: Postgres sets its own timers by that clock, and once the clock is
 * back, one of them waits for as long as it was ahead and keeps the process alive.
 */
export const closed = closeDatabase;

const TIME = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/, ID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;
/** Rows as text, to look for a number in. Without their times and ids: "12.832Z" contains "2.83", and "c777046b-…" 777. */
export const rowsText = (rows: unknown) => JSON.stringify(rows, (_, value) => (typeof value === "string" && (TIME.test(value) || ID.test(value)) ? undefined : value));
