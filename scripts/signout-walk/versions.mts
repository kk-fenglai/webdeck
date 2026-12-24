// Temporary: main as it was before this branch and this branch on one PostgreSQL database, in the order of a deployment and its undoing:
// the old code, the migration, the old code, both, the old code again, the new code again. Says at each step who is signed in.
//   versions.mts pg | neon <source of main>
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { checks, Client, HERE, same, start, type Driver, type Site } from "./harness.mts";

const driver = process.argv[2] as Driver, MAIN = process.argv[3];
const { check, note, end } = checks(`old and new code, ${driver}`, 25);
const name = `walk_versions_${driver}`, at = new URL(process.env.DATABASE_URL!);
const server = new Client({ connectionString: at.href });
await server.connect();
await server.query(`drop database if exists ${name}`);
await server.query(`create database ${name}`);
at.pathname = `/${name}`;
const db = new Client({ connectionString: at.href });
await db.connect();
const rows = async <T,>(text: string, values: unknown[] = []) => (await db.query(text, values)).rows as T[];
const migrate = (tree: string) => execFileSync("npx", ["drizzle-kit", "migrate"], { cwd: `${tree}/apps/web`, env: { ...process.env, DATABASE_URL: at.href }, stdio: "pipe" });

const OLD = "walk-only-old-1", SAVED = "/settings/account?saved=password";
const people: Record<string, string> = {}, devices: Record<string, { who: string; session: string }> = {};
const mail = (who: string) => `${who}-${driver}@example.com`;
const got = (device: string, who: string, session: string) => { devices[device] = { who, session }; return session !== ""; };
/** Asks every device who it is, says it, and compares: `out` are those that have to sign in again. */
async function signedIn(site: Site, when: string, out: string[]) {
  const is: string[] = [];
  for (const [device, { who, session }] of Object.entries(devices)) if (await site.whoIs(session) === people[who]) is.push(device);
  const not = Object.keys(devices).filter((d) => !is.includes(d));
  note(`${when}: signed in ${is.join(", ") || "nobody"}; has to sign in again: ${not.join(", ") || "nobody"}`);
  check(`${when}: ${out.length ? `out are ${out.join(", ")}, and nobody else` : "everybody is still signed in"}`, same(not.sort(), [...out].sort()), not);
}

type Shape = { rows: Record<string, unknown[]>; columns: Record<string, unknown>[]; rules: unknown[]; files: Record<string, string>; migrations: number };
/** Everything in the database: each row of each table, the columns, keys and indexes, and the file each table is stored in. */
async function shape(): Promise<Shape> {
  const tables = (await rows<{ t: string }>("select tablename as t from pg_tables where schemaname = 'public' order by 1")).map((r) => r.t);
  const all: Shape["rows"] = {};
  for (const t of tables) all[t] = (await rows<{ r: unknown }>(`select to_jsonb(x) as r from "${t}" x order by to_jsonb(x)::text`)).map((r) => r.r);
  return {
    rows: all,
    columns: await rows("select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by table_name, column_name"),
    rules: await rows("select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as d from pg_constraint where connamespace = 'public'::regnamespace union all select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2, 3"),
    files: Object.fromEntries((await rows<{ n: string; f: string }>("select relname as n, relfilenode::text as f from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1")).map((r) => [r.n, r.f])),
    migrations: (await rows<{ n: number }>("select count(*)::int as n from drizzle.__drizzle_migrations"))[0].n,
  };
}
const version = async (who: string) => (await rows<{ v: number | null }>("select session_version as v from users where id = $1", [people[who]]))[0].v;

migrate(MAIN);
let old = await start(MAIN, driver, at.href);
got("lin-1", "lin", (await old.register(mail("lin"), OLD)).session);
people.lin = (await old.whoIs(devices["lin-1"].session))!;
got("lin-2", "lin", (await old.login(mail("lin"), OLD)).session);
got("mei-1", "mei", (await old.register(mail("mei"), OLD)).session);
people.mei = (await old.whoIs(devices["mei-1"].session))!;
got("mei-2", "mei", (await old.login(mail("mei"), OLD)).session);
const TOKEN = `wd_${"x".repeat(40)}`;
await rows("insert into orgs (id, name, slug) values ('org', 'Kaiyue', 'kaiyue')");
for (const who of ["lin", "mei"]) await rows("insert into members (id, org_id, user_id, role) values ($1, 'org', $1, 'admin')", [people[who]]);
await rows("insert into api_tokens (id, user_id, org_id, name, hash, prefix) values ('token', $1, 'org', 'laptop', $2, 'wd_xxxxxxx')", [people.lin, createHash("sha256").update(TOKEN).digest("hex")]);
await signedIn(old, "main's code, before the migration", []);

const before = await shape();
migrate(HERE);
const after = await shape();
const added = after.columns.filter((c) => !before.columns.some((b) => same(b, c)));
check("the migration adds one column, which may be empty and has no default", after.columns.length === before.columns.length + 1 && same(added, [{ table_name: "users", column_name: "session_version", data_type: "integer", is_nullable: "YES", column_default: null }]), added);
check("it is empty for everybody", before.rows.users.length === 2 && after.rows.users.every((u) => (u as { session_version: unknown }).session_version === null), after.rows.users.length);
const without = { ...after.rows, users: after.rows.users.map((u) => { const { session_version: _, ...rest } = u as Record<string, unknown>; return rest; }) };
const sorted = (r: Shape["rows"]) => Object.fromEntries(Object.entries(r).map(([t, all]) => [t, all.map((x) => JSON.stringify(Object.entries(x as object).sort())).sort()]));
check("every row of every table is as it was", same(sorted(without), sorted(before.rows)), Object.keys(before.rows).length);
check("keys and indexes are as they were, and no table was written anew", same(after.rules, before.rules) && same(after.files, before.files), "");
check("one migration ran", after.migrations === before.migrations + 1, [before.migrations, after.migrations]);
note(`compared ${Object.keys(before.rows).length} tables, ${before.columns.length} columns and ${before.rules.length} keys and indexes; ${before.migrations} migrations before, ${after.migrations} after`);

await signedIn(old, "main's code, still running after the migration", []);
old.stop();
old = await start(MAIN, driver, at.href);
got("ken-1", "ken", (await old.register(mail("ken"), OLD)).session);
people.ken = (await old.whoIs(devices["ken-1"].session))!;
check("main's code on the new database: registering and signing in work", !!people.ken && got("lin-3", "lin", (await old.login(mail("lin"), OLD)).session), devices);
const changed = await old.change(devices["mei-1"].session, OLD, "walk-only-mei-2");
check("main's code on the new database: a password change is saved, only the new password signs in, and no version is written",
  changed.to === SAVED && (await old.login(mail("mei"), OLD)).says !== null && got("mei-3", "mei", (await old.login(mail("mei"), "walk-only-mei-2")).session) && await version("mei") === null, [changed.to, await version("mei")]);
await signedIn(old, "main's code on the new database, after mei changed the password there", []);

const now = await start(HERE, driver, at.href);
await signedIn(now, "the new code takes over", []);
got("lin-new", "lin", (await now.login(mail("lin"), OLD)).session);
check("both running: main's code knows a sign-in made by the new one", await old.whoIs(devices["lin-new"].session) === people.lin);
const change = await now.change(devices["lin-new"].session, OLD, "walk-only-lin-2");
devices["lin-new"].session = change.session;
check("the new code: lin changes the password on lin-new, and the version is 1", change.to === SAVED && await version("lin") === 1, [change.to, await version("lin")]);
const OUT = ["lin-1", "lin-2", "lin-3"];
await signedIn(now, "the new code, after that change", OUT);
await signedIn(old, "main's code, still running beside it", []);
check("a cookie renewed by main's code keeps what it was: lin-new stays in, lin-1 stays out", await now.whoIs(await old.renew(devices["lin-new"].session)) === people.lin && await now.whoIs(await old.renew(devices["lin-1"].session)) === null);
got("lin-late", "lin", (await old.login(mail("lin"), "walk-only-lin-2")).session);
await signedIn(now, "the new code, lin-late having signed in on main's code after the change", [...OUT, "lin-late"]);
got("lin-late", "lin", (await now.login(mail("lin"), "walk-only-lin-2")).session);
check("lin-late signs in once more, on the new code, and is in", await now.whoIs(devices["lin-late"].session) === people.lin);
check("Claude's token is lin's on both", await now.token(TOKEN) === people.lin && await old.token(TOKEN) === people.lin);

await signedIn(old, "back to main's code: those that were out are in again", []);
got("lin-back", "lin", (await old.login(mail("lin"), "walk-only-lin-2")).session);
got("eva-1", "eva", (await old.register(mail("eva"), OLD)).session);
people.eva = (await old.whoIs(devices["eva-1"].session))!;
const again = await old.change(devices["lin-back"].session, "walk-only-lin-2", "walk-only-lin-3");
check("back to main's code: signing in, registering and changing the password work, and the version stays 1", !!people.eva && again.to === SAVED && (await old.login(mail("lin"), "walk-only-lin-3")).session !== "" && await version("lin") === 1, [again.to, await version("lin")]);
await signedIn(old, "main's code, after a password change there", []);
await signedIn(now, "the new code once more", [...OUT, "lin-back"]);
got("lin-back", "lin", (await now.login(mail("lin"), "walk-only-lin-3")).session);
check("lin-back signs in once more, and is in", await now.whoIs(devices["lin-back"].session) === people.lin);
const http = await old.overHttp() + await now.overHttp();
check(driver === "neon" ? "every query of the site went over HTTP" : "no query of the site went over HTTP", driver === "neon" ? http > 50 : http === 0, http);
end();
