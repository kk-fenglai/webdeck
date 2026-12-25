// Temporary: the button of the confirmation page while something else happens to the account, on a PostgreSQL server with several connections.
//   taken.mts pg | neon
// With "neon" the site picks the driver it uses in production, which sends each query over HTTP. What answers here is this script, in the
// place of Neon's own service: it runs the query on the same PostgreSQL and gives back rows and errors in the form that driver reads.
import { actAs, form } from "../../apps/web/lib/test-session";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";

const driver = process.argv[2] as "pg" | "neon", REAL = process.env.DATABASE_URL!;
const { Pool, Client } = createRequire(new URL("../../apps/web/package.json", import.meta.url))("pg") as typeof import("pg");
const pool = new Pool({ connectionString: REAL, max: 5 }), other = new Client({ connectionString: REAL });
await other.connect();

const NEON = "https://api.walk.neon.build/sql", MAIL = "http://mail.invalid";
if (driver === "neon") process.env.DATABASE_URL = "postgres://walk:walk@made-up.walk.neon.build/walk";
process.env.RESEND_API_KEY = "fake";
process.env.RESEND_BASE_URL = MAIL;
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";

const ERROR_FIELDS = ["severity", "code", "detail", "hint", "position", "internalPosition", "internalQuery", "where", "schema", "table", "column", "dataType", "constraint", "file", "line", "routine"];
const asText = { getTypeParser: () => (v: unknown) => v };
let overHttp = 0;
const mails: string[] = [];
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const to = url instanceof Request ? url.url : String(url);
  if (to.startsWith(MAIL)) { mails.push([JSON.parse(String(init?.body)).to].flat().join()); return Response.json({ id: "1" }); }
  if (to !== NEON) throw new Error(`nothing may be sent to ${new URL(to).origin}`);
  overHttp++;
  const { query, params } = JSON.parse(String(init?.body));
  try {
    const { command, rowCount, rows, fields } = await pool.query({ text: query, values: params, rowMode: "array", types: asText } as never);
    return Response.json({ command, rowCount, rows, fields });
  } catch (e) {
    const error = e as Error & Record<string, unknown>;
    return Response.json({ message: error.message, ...Object.fromEntries(ERROR_FIELDS.map((f) => [f, error[f] ?? null])) }, { status: 400 });
  }
}) as typeof fetch;

const { db } = await import("../../apps/web/lib/db/index");
const { users } = await import("../../apps/web/lib/db/schema");
const { newEmailChange } = await import("../../apps/web/lib/account");
const route = await import("../../apps/web/app/api/account/confirm-email/route");

const EXPECTED = 13;
let ran = 0, passed = 0, made = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} taken (${driver}): ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function person() {
  mails.length = 0;
  const id = `${driver}-${Date.now().toString(36)}-${made++}`, change = newEmailChange(new Date()), old = `${id}@example.com`, to = `${id}-new@example.com`;
  await db.insert(users).values({ id, email: old, pendingEmail: to, pendingEmailHash: change.hash, pendingEmailExpires: change.expiresAt });
  const row = async () => (await db.select().from(users).where(eq(users.id, id)))[0];
  const press = async () => {
    const res = await route.POST(new NextRequest("http://localhost:3000/api/account/confirm-email", { method: "POST", body: form({ token: change.token }) })).catch((e) => e as Error);
    return res instanceof Response ? { status: res.status, says: (await res.text()).match(/<h1>(.*?)<\/h1>/)?.[1] } : { status: 0, says: `threw ${res.name}: ${String((res.cause as Error | undefined)?.message ?? "")}` };
  };
  return { id, old, to, row, was: await row(), press: (times = 1) => actAs("nobody", () => Promise.all(Array.from({ length: times }, press)), { cookies: { lang: "zh" } }).then((r) => r.value!) };
}
/** Presses the button, waits until the change waits for what `other` holds, and only then lets `other` finish. */
async function meanwhile(p: Awaited<ReturnType<typeof person>>, first: [string, unknown[]], end: "commit" | "rollback", { times = 1, then }: { times?: number; then?: [string, unknown[]] } = {}) {
  await other.query("begin");
  let answers: ReturnType<typeof p.press>;
  try {
    await other.query(...first);
    answers = p.press(times);
    const deadline = Date.now() + 15_000;
    const waiting = async () => (await pool.query("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows[0].n as number;
    while (await waiting() < times) { if (Date.now() > deadline) throw new Error("the change does not wait"); await new Promise((r) => setTimeout(r, 10)); }
    if (then) await other.query(...then);
    await other.query(end);
  } catch (e) { await other.query("rollback"); throw e; }
  return answers;
}
const TAKE = "insert into users (id, email) values ($1, $2)", HOLD = "select 1 from users where id = $1 for update";
const CHANGED = "登录邮箱已修改", TAKEN = "这个邮箱已经被另一个账号使用", INVALID = "这个确认链接已经失效";

{
  const p = await person(), answers = await meanwhile(p, [TAKE, [`${p.id}-faster`, p.to]], "commit");
  check("another account takes the address between the check and the change: the page says so", same(answers, [{ status: 409, says: TAKEN }]), answers);
  check("then the account is as it was", same(await p.row(), p.was), await p.row());
  check("then the address is the other account's", (await db.select().from(users).where(eq(users.email, p.to)))[0]?.id === `${p.id}-faster`);
  check("then no notice is sent", !mails.length, mails);
}
{
  const p = await person(), answers = await meanwhile(p, [TAKE, [`${p.id}-faster`, p.to]], "rollback");
  check("the other account backs out: the address is changed", same(answers, [{ status: 200, says: CHANGED }]) && (await p.row()).email === p.to, [answers, await p.row()]);
  check("the other account backs out: one notice to the old address", same(mails, [p.old]), mails);
}
{
  const p = await person(), answers = await meanwhile(p, [HOLD, [p.id]], "commit", { times: 2 });
  check("pressed twice at once: both say that it is changed", same(answers, Array(2).fill({ status: 200, says: CHANGED })) && (await p.row()).email === p.to, [answers, await p.row()]);
  check("pressed twice at once: one notice", same(mails, [p.old]), mails);
}
{
  const p = await person(), answers = await meanwhile(p, [HOLD, [p.id]], "commit", { then: ["update users set pending_email = null, pending_email_hash = null, pending_email_expires = null where id = $1", [p.id]] });
  check("called off between the check and the change: the link no longer works", same(answers, [{ status: 404, says: INVALID }]), answers);
  check("called off between the check and the change: the address stays, no notice", (await p.row()).email === p.old && !mails.length, [await p.row(), mails]);
}
{
  const p = await person();
  await other.query("create or replace function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused' using errcode = 'unique_violation', constraint = 'some_other_unique'; end $$");
  await other.query(`create trigger refuse before update on users for each row when (old.id = '${p.id}') execute function refuse()`);
  const answers = await p.press().finally(() => other.query("drop trigger refuse on users"));
  check("another unique constraint is not taken for that: the error goes on", answers[0].status === 0 && answers[0].says!.includes("refused"), answers);
  check("then nothing changed", same(await p.row(), p.was) && !mails.length, [await p.row(), mails]);
}
check(driver === "neon" ? "every query of the site went over HTTP" : "no query of the site went over HTTP", driver === "neon" ? overHttp > 20 : overHttp === 0, overHttp);

console.log(`checks (taken, ${driver}): expected ${EXPECTED}, ran ${ran}, passed ${passed}`);
process.exit(ran === EXPECTED && passed === EXPECTED ? 0 : 1);
