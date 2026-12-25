// Temporary: the code before this change and the code after it on one PostgreSQL database, in the order of a deployment and its undoing:
// the old code, the migration, the old code, the new code, the old code again, the new code again.
//   versions.mts <source of the code before>
import { execFileSync } from "node:child_process";
import { checks, Client, HERE, same, start } from "./harness.mts";

const BEFORE = process.argv[2];
const { check, note, end } = checks("old and new code", 24);
const name = "walk_versions", at = new URL(process.env.DATABASE_URL!);
const server = new Client({ connectionString: at.href });
await server.connect();
await server.query(`drop database if exists ${name}`);
await server.query(`create database ${name}`);
// a server that is not on UTC: the migration may not write its own hour
await server.query(`alter database ${name} set timezone to 'Asia/Shanghai'`);
at.pathname = `/${name}`;
const db = new Client({ connectionString: at.href });
await db.connect();
const rows = async <T,>(text: string, values: unknown[] = []) => (await db.query(text, values)).rows as T[];
const migrate = (tree: string) => execFileSync("npx", ["drizzle-kit", "migrate"], { cwd: `${tree}/apps/web`, env: { ...process.env, DATABASE_URL: at.href }, stdio: "pipe" });

type Shape = { rows: Record<string, Record<string, unknown>[]>; columns: Record<string, unknown>[]; rules: unknown[]; files: Record<string, string>; migrations: number };
/** Everything in the database: each row of each table, the columns, keys and indexes, and the file each table is stored in. */
async function shape(): Promise<Shape> {
  const tables = (await rows<{ t: string }>("select tablename as t from pg_tables where schemaname = 'public' order by 1")).map((r) => r.t);
  const all: Shape["rows"] = {};
  for (const t of tables) all[t] = (await rows<{ r: Record<string, unknown> }>(`select to_jsonb(x) as r from "${t}" x`)).map((r) => r.r);
  return {
    rows: all,
    columns: await rows("select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by table_name, column_name"),
    rules: await rows("select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as d from pg_constraint where connamespace = 'public'::regnamespace union all select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2, 3"),
    files: Object.fromEntries((await rows<{ n: string; f: string }>("select relname as n, relfilenode::text as f from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1")).map((r) => [r.n, r.f])),
    migrations: (await rows<{ n: number }>("select count(*)::int as n from drizzle.__drizzle_migrations"))[0].n,
  };
}
const sorted = (r: Shape["rows"]) => Object.fromEntries(Object.entries(r).map(([t, all]) => [t, all.map((x) => JSON.stringify(Object.entries(x).sort())).sort()]));

migrate(BEFORE);
const ORG = "org", ADMIN = "ada", mail = (who: string) => `${who}@example.com`;
await rows("insert into orgs (id, name, slug) values ($1, 'Kaiyue', 'kaiyue')", [ORG]);
const PEOPLE = ["ada", "bo", "cy", "dee", "eli", "fay", "gus", "hal", "ivy", "jo", "kay", "leo", "mia"];
for (const who of PEOPLE) await rows("insert into users (id, email) values ($1, $2)", [who, mail(who)]);
await rows("insert into members (id, org_id, user_id, role) values ('m-ada', $1, $2, 'admin')", [ORG, ADMIN]);
const isIn = async (who: string) => (await rows("select 1 from members where org_id = $1 and user_id = $2", [ORG, who])).length === 1;
type Row = { id: string; token: string; used: boolean; any_email: boolean | null; days: number | null };
/** The newest invitation to this person, and in how many days it ends. */
const inviteOf = async (who: string) => (await rows<Row>("select id, token, accepted_at is not null as used, any_email, (extract(epoch from expires_at - (now() at time zone 'utc')) / 86400)::float8 as days from invites where email = $1 order by created_at desc limit 1", [mail(who)]))[0];
const near = (days: number | null, want: number) => days !== null && days <= want && days > want - 0.01;
const page = (token: string) => `/onboarding?invite=${token}`;
const tokenOf = async (who: string) => (await rows<{ token: string }>("select token from invites where email = $1 order by created_at desc limit 1", [mail(who)]))[0].token;

let old = await start(BEFORE, at.href);
for (const who of ["bo", "cy", "dee", "eli", "fay"]) await old.invite(ADMIN, ORG, mail(who));
await rows("update invites set created_at = created_at - interval '60 days' where email = $1", [mail("dee")]);
check("the code before, on its own database: cy joins with an invitation", await old.join("cy", await tokenOf("cy")) === "/home" && await isIn("cy"));

const before = await shape();
migrate(HERE);
const after = await shape();
const added = after.columns.filter((c) => !before.columns.some((b) => same(b, c))), column = (column_name: string, data_type: string) => ({ table_name: "invites", column_name, data_type, is_nullable: "YES", column_default: null });
check("the migration adds two columns, which may be empty and have no default", after.columns.length === before.columns.length + 2 && same(added, [column("any_email", "boolean"), column("expires_at", "timestamp without time zone")]), added);
const open = await Promise.all(["bo", "dee", "eli", "fay"].map(inviteOf));
check("each open invitation, also one from 60 days ago, ends in 14 days and is open to anyone with the link", open.every((i) => near(i.days, 14) && i.any_email === true), open);
const used = await inviteOf("cy");
check("the used one gets neither", used.used && used.days === null && used.any_email === null, used);
const without = { ...after.rows, invites: after.rows.invites.map(({ expires_at: _, any_email: __, ...rest }) => rest) };
check("every row of every table is otherwise as it was", before.rows.invites.length === 5 && same(sorted(without), sorted(before.rows)), Object.keys(before.rows).length);
check("keys and indexes are as they were, and no table was written anew", same(after.rules, before.rules) && same(after.files, before.files));
check("one migration ran", after.migrations === before.migrations + 1, [before.migrations, after.migrations]);
note(`compared ${Object.keys(before.rows).length} tables, ${before.columns.length} columns and ${before.rules.length} keys and indexes; ${before.migrations} migrations before, ${after.migrations} after`);

check("the code before, still running: an earlier invitation is accepted", await old.join("bo", (await inviteOf("bo")).token) === "/home" && await isIn("bo"));
for (const who of ["gus", "hal", "ivy"]) await old.invite(ADMIN, ORG, mail(who));
const between = await inviteOf("gus");
check("the code before, still running: it invites, and writes neither column", between.days === null && between.any_email === null, between);

let now = await start(HERE, at.href);
const dee = (await inviteOf("dee")).token;
check("the new code: an earlier invitation lets in whoever has the link", await now.join("jo", dee) === "/home" && await isIn("jo"));
check("and only once", await now.join("dee", dee) === page(dee) && !await isIn("dee"));
await rows("update invites set expires_at = (now() at time zone 'utc') - interval '1 minute' where email = $1", [mail("fay")]);
check("and not after its end", await now.join("fay", (await inviteOf("fay")).token) === page((await inviteOf("fay")).token) && !await isIn("fay"));
check("one made by the code before after the migration is for its address only", await now.join("kay", between.token) === page(between.token) && !await isIn("kay") && await now.join("gus", between.token) === "/home" && await isIn("gus"));
await rows("update invites set created_at = (now() at time zone 'utc') - interval '13 days 23 hours' where email = $1", [mail("hal")]);
await rows("update invites set created_at = (now() at time zone 'utc') - interval '14 days 1 minute' where email = $1", [mail("ivy")]);
check("and lasts 14 days from when it was made", await now.join("hal", (await inviteOf("hal")).token) === "/home" && await now.join("ivy", (await inviteOf("ivy")).token) !== "/home" && await isIn("hal") && !await isIn("ivy"));
const eli = await inviteOf("eli");
await now.resend(ADMIN, ORG, eli.id);
const again = await inviteOf("eli");
check("an earlier one that is sent again is a new one: another link, seven days, its address only", again.id === eli.id && again.token !== eli.token && near(again.days, 7) && again.any_email === null, again);
check("the earlier link and another person are refused, and its person joins", await now.join("eli", eli.token) === page(eli.token) && await now.join("kay", again.token) === page(again.token) && !await isIn("kay") && await now.join("eli", again.token) === "/home" && await isIn("eli"));
await now.invite(ADMIN, ORG, mail("kay"));
await now.invite(ADMIN, ORG, mail("leo"));
const fresh = await inviteOf("kay");
check("a new one ends in seven days and is for its address", near(fresh.days, 7) && fresh.any_email === null, fresh);
now.stop();

old.stop();
old = await start(BEFORE, at.href);
check("back to the code before: a new invitation is accepted, by anyone with the link again", await old.join("mia", fresh.token) === "/home" && await isIn("mia"));
await rows("update invites set expires_at = (now() at time zone 'utc') - interval '1 day' where email = $1", [mail("leo")]);
check("and after its end", await old.join("leo", (await inviteOf("leo")).token) === "/home" && await isIn("leo"));
check("and removing a member works", await old.remove(ADMIN, ORG, (await rows<{ id: string }>("select id from members where user_id = 'mia'"))[0].id) === "/settings" && !await isIn("mia"));
await old.invite(ADMIN, ORG, mail("dee"));
now = await start(HERE, at.href);
const last = await inviteOf("dee");
check("the new code once more: an invitation used meanwhile stays used", await now.join("kay", fresh.token) === page(fresh.token) && !await isIn("kay"));
check("one made meanwhile is for its address only", await now.join("mia", last.token) === page(last.token) && !await isIn("mia"));
check("and lets its person in", await now.join("dee", last.token) === "/home" && await isIn("dee"));
check("no code ever wrote that anyone may use one", same(await rows("select email from invites where any_email order by email"), ["bo", "dee", "fay"].map((w) => ({ email: mail(w) }))), await rows("select email, any_email from invites"));
end();
