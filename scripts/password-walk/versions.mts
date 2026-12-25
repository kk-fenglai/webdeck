// Temporary: the code before this change and the code after it on one PostgreSQL database, in the order of a deployment and its undoing:
// the old code, the migration, the old code, the new code, the old code again, the new code again.
//   versions.mts <source of the code before>
import { execFileSync } from "node:child_process";
import { hashUserPassword } from "../../apps/web/lib/password";
import { checks, Client, HERE, same, start } from "./harness.mts";

const BEFORE = process.argv[2];
const { check, note, end } = checks("old and new code", 13);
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
const ANN = "ann@example.com", RIGHT = "walk-only-1234", OFFICE = "192.0.2.1", WRONG = "邮箱或密码不正确。", WAIT = /^密码输错次数太多。请等 1[45] 分钟再试，也可以改用邮件链接登录。$/;
await rows("insert into orgs (id, name, slug) values ('org', 'Kaiyue', 'kaiyue')");
await rows("insert into users (id, email, password_hash) values ('ann', $1, $2)", [ANN, await hashUserPassword(RIGHT)]);
await rows("insert into members (id, org_id, user_id, role) values ('m', 'org', 'ann', 'admin')");

const old = await start(BEFORE, at.href), now = await start(HERE, at.href);
check("the code before, on its own database: she signs in", await old.signIn(ANN, RIGHT, OFFICE) === "in");
check("the new code before the migration: she signs in", await now.signIn(ANN, RIGHT, OFFICE) === "in");
check("and a wrong password does not", await now.signIn(ANN, "no", OFFICE) === WRONG);

const before = await shape();
migrate(HERE);
const after = await shape();
const added = after.columns.filter((c) => !before.columns.some((b) => same(b, c))), column = (column_name: string, data_type: string) => ({ table_name: "rate_limits", column_name, data_type, is_nullable: "NO", column_default: null });
check("the migration adds one table of three columns", after.columns.length === before.columns.length + 3 && same(added, [column("count", "integer"), column("key", "text"), column("window_start", "timestamp without time zone")]), added);
const { rate_limits: fresh, ...others } = after.rows;
check("which is empty, and every row of every other table is as it was", fresh.length === 0 && before.rows.users.length === 1 && same(sorted(others), sorted(before.rows)), Object.keys(before.rows).length);
const { rate_limits: _, ...files } = after.files;
check("the other tables' keys and indexes are as they were, and none was written anew", same(after.rules.filter((r) => !JSON.stringify(r).includes("rate_limits")), before.rules) && same(files, before.files));
check("one migration ran", after.migrations === before.migrations + 1, [before.migrations, after.migrations]);
note(`compared ${Object.keys(before.rows).length} tables, ${before.columns.length} columns and ${before.rules.length} keys and indexes; ${before.migrations} migrations before, ${after.migrations} after`);

const counted = () => rows("select count from rate_limits");
check("the code before, still running: she signs in, and nothing is counted", await old.signIn(ANN, RIGHT, OFFICE) === "in" && (await counted()).length === 0);
const said: string[] = [];
for (let i = 0; i < 10; i++) said.push(await now.signIn(ANN, "no", OFFICE));
check("the new code: ten wrong passwords are told so", said.every((s) => s === WRONG), said);
const eleventh = await now.signIn(ANN, RIGHT, OFFICE);
check("and then she has to wait", WAIT.test(eleventh), eleventh);
check("the code before again: she signs in", await old.signIn(ANN, RIGHT, OFFICE) === "in");
check("and the count is as it was", same(await counted(), [{ count: 10 }]), await counted());
const again = await now.signIn(ANN, RIGHT, OFFICE);
check("the new code again: she has to wait", WAIT.test(again), again);
old.stop(); now.stop();
await db.end();
await server.query(`drop database ${name} with (force)`);
await server.end();
end();
