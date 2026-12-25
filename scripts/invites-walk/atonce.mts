// Temporary: an invitation accepted by two at the same moment, and while it is withdrawn, sent again, or its person removed, on a PostgreSQL
// server. Two copies of the site's code do it, each with its own connections, and a further connection decides who has to wait.
//   atonce.mts [<source without the lock on the invitation>]
import { randomUUID } from "node:crypto";
import { checks, Client, HERE, Pool, start } from "./harness.mts";

const without = process.argv[2];
const { check, note, end } = checks(`at once${without ? ", control" : ""}`, without ? 3 : 17, !!without);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 }), other = new Client({ connectionString: process.env.DATABASE_URL });
await other.connect();
const [one, two] = await Promise.all([start(without ?? HERE), start(without ?? HERE)]);

const org = `org-${randomUUID()}`, admin = await person();
await pool.query("insert into orgs (id, name, slug) values ($1, 'Kaiyue', $1)", [org]);
await pool.query("insert into members (id, org_id, user_id, role) values ($1, $2, $1, 'admin')", [admin, org]);
async function person() {
  const id = randomUUID();
  await pool.query("insert into users (id, email) values ($1, $2)", [id, `${id}@example.com`]);
  return id;
}
/** An invitation to this person, or with `anyone` one from before the change. */
async function invited(who: string, anyone = false) {
  const id = randomUUID(), token = randomUUID();
  await pool.query("insert into invites (id, org_id, email, role, token, expires_at, any_email) values ($1, $2, $3, 'rep', $4, now() at time zone 'utc' + interval '1 day', $5)", [id, org, `${who}@example.com`, token, anyone || null]);
  return { id, token };
}
const count = async (text: string, ...values: unknown[]) => (await pool.query(`select count(*)::int as n from ${text}`, values)).rows[0].n as number;
const isIn = (who: string) => count("members where org_id = $1 and user_id = $2", org, who);
const row = async (id: string) => (await pool.query("select token, accepted_at is not null as used from invites where id = $1", [id])).rows[0] as { token: string; used: boolean } | undefined;
async function waiting(n: number) {
  for (const deadline = Date.now() + 10_000; ;) {
    if (await count("pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'") === n) return;
    if (Date.now() > deadline) throw new Error(`there are not ${n} waiting`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
/** Starts both while a row they need is held, the second once the first waits, and lets them go. */
async function inTurn(table: "invites" | "users", id: string, first: () => Promise<string>, second: () => Promise<string>) {
  await other.query("begin");
  let both: Promise<string>[] = [];
  try {
    await other.query(`select 1 from ${table} where id = $1 for update`, [id]);
    both = [first()]; await waiting(1);
    both.push(second()); await waiting(2);
  } finally { await other.query("commit"); }
  return Promise.all(both);
}
const refused = (token: string) => `/onboarding?invite=${token}`, closed = /^\/settings\?.*invite\.closed/;

if (!without) {
  const who = await person(), inv = await invited(who);
  const at = await inTurn("invites", inv.id, () => one.join(who, inv.token), () => two.withdraw(admin, org, inv.id));
  check("accepted, then withdrawn: the person is in, and the admin is told that it is too late", at[0] === "/home" && await isIn(who) === 1 && closed.test(decodeURIComponent(at[1])), at);
  check("and the invitation stays, as used", (await row(inv.id))?.used === true);
}
if (!without) {
  const who = await person(), inv = await invited(who);
  const at = await inTurn("invites", inv.id, () => two.withdraw(admin, org, inv.id), () => one.join(who, inv.token));
  check("withdrawn, then accepted: the person is not in, and is back on the page that says why", at[1] === refused(inv.token) && await isIn(who) === 0, at);
  check("and the invitation is gone", at[0] === "/settings" && !await row(inv.id), at);
}
if (!without) {
  const who = await person(), inv = await invited(who);
  const at = await inTurn("invites", inv.id, () => one.join(who, inv.token), () => two.resend(admin, org, inv.id));
  check("accepted, then sent again: the person is in, and the admin is told that it is too late", at[0] === "/home" && await isIn(who) === 1 && closed.test(decodeURIComponent(at[1])), at);
  const after = await row(inv.id);
  check("and the invitation is used, with the link it had", after?.used === true && after.token === inv.token, after);
}
if (!without) {
  const who = await person(), inv = await invited(who);
  const at = await inTurn("invites", inv.id, () => two.resend(admin, org, inv.id), () => one.join(who, inv.token));
  const after = await row(inv.id);
  check("sent again, then accepted with the earlier link: the person is not in", at[1] === refused(inv.token) && await isIn(who) === 0 && after?.used === false, [at, after]);
  check("and joins with the new one", after!.token !== inv.token && await one.join(who, after!.token) === "/home" && await isIn(who) === 1, after);
}
if (!without) {
  const who = await person(), inv = await invited(who);
  await pool.query("insert into members (id, org_id, user_id, role) values ($1, $2, $1, 'rep')", [who, org]);
  const at = await inTurn("users", who, () => two.remove(admin, org, who), () => one.join(who, inv.token));
  check("a member is removed, then accepts an open invitation: is not in, and the invitation is gone", at[1] === refused(inv.token) && await isIn(who) === 0 && !await row(inv.id), at);
}
if (!without) {
  const who = await person(), inv = await invited(who);
  await pool.query("insert into members (id, org_id, user_id, role) values ($1, $2, $1, 'rep')", [who, org]);
  const at = await inTurn("users", who, () => one.join(who, inv.token), () => two.remove(admin, org, who));
  check("a member accepts an open invitation, then is removed: is not in, and the invitation is gone", at[0] === "/home" && await isIn(who) === 0 && !await row(inv.id), at);
}
if (!without) {
  const who = await person(), inv = await invited(who);
  const at = await inTurn("users", who, () => one.join(who, inv.token), () => two.join(who, inv.token));
  check("one person accepts in two windows: both lead in, and there is one membership", at.join() === "/home,/home" && await isIn(who) === 1, at);
}
{
  const [a, b] = [await person(), await person()], inv = await invited(a, true);
  const at = await inTurn("invites", inv.id, () => one.join(a, inv.token), () => two.join(b, inv.token));
  check("two people accept one earlier invitation: the first is in", at[0] === "/home" && await isIn(a) === 1, at);
  check("and the second is not, and is back on the page that says why", at[1] === refused(inv.token) && await isIn(b) === 0, at, true);
}
if (!without) {
  let joined = 0;
  for (let round = 0; round < 3; round++) {
    const people = await Promise.all([0, 1, 2, 3, 4].map(person)), inv = await invited(people[0], true);
    const at = await Promise.all(people.map((p, i) => (i % 2 ? two : one).join(p, inv.token)));
    const n = (await Promise.all(people.map(isIn))).reduce((x, y) => x + y);
    joined += n;
    check(`five people accept one earlier invitation, time ${round + 1}: one is in`, n === 1 && at.filter((x) => x === "/home").length === 1, at);
  }
  note(`of three times five people, ${joined} are in`);
}
{
  const who = await person(), inv = await invited(admin);
  check("someone else's invitation leads back to its page and joins nobody", await one.join(who, inv.token) === refused(inv.token) && await isIn(who) === 0);
}
end();
