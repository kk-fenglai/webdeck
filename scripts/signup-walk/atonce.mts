// Temporary: a new password saved by the holder of the mailbox at the same moment as something else, on a PostgreSQL server. Two copies of the
// site's code do it, each with its own connections, and a further connection holds the account's row to decide who has to wait.
//   atonce.mts [<source without the lock where a connection is made>]
import { createHash, randomUUID } from "node:crypto";
import { hashUserPassword } from "../../apps/web/lib/password";
import { checks, Client, HERE, Pool, start } from "./harness.mts";

const without = process.argv[2];
const { check, note, end } = checks(`at once${without ? ", control" : ""}`, without ? 1 : 17, !!without);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 }), other = new Client({ connectionString: process.env.DATABASE_URL });
await other.connect();
const [one, two] = await Promise.all([start(without ?? HERE), start(without ?? HERE)]);
const OLD = "walk-only-1234", NEW = "new-walk-5678", THIRD = "third-walk-90", passwordHash = await hashUserPassword(OLD), org = `org-${randomUUID()}`;
const rows = async <T,>(text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as T[];
note((await rows<{ server_version: string }>("show server_version"))[0].server_version);
await rows("insert into orgs (id, name, slug) values ($1, 'Kaiyue', $1)", [org]);

/** Someone whose address nobody confirmed, a device signed in with the earlier password, and links from sign-in mails. */
async function person(links = 1) {
  const id = randomUUID(), email = `${id}@example.com`, tokens = Array.from({ length: links }, () => randomUUID());
  await rows("insert into users (id, email, password_hash) values ($1, $2, $3)", [id, email, passwordHash]);
  await rows("insert into members (id, org_id, user_id, role) values ($1, $2, $1, 'admin')", [id, org]);
  for (const t of tokens) await rows("insert into verification_tokens (identifier, token, expires) values ($1, $2, now() at time zone 'utc' + interval '1 hour')", [email, createHash("sha256").update(`${t}only-for-this-test`).digest("hex")]);
  return { id, email, tokens, device: await one.signIn(email, OLD) };
}
type User = { password_hash: string; session_version: number | null; pending_email: string | null; confirmed: boolean };
const user = async (id: string) => (await rows<User>("select password_hash, session_version, pending_email, email_verified is not null as confirmed from users where id = $1", [id]))[0];
const live = async (id: string) => (await rows("select 1 from api_tokens where user_id = $1 and revoked_at is null", [id])).length;
async function waiting(n: number) {
  for (const deadline = Date.now() + 10_000; ;) {
    if ((await rows<{ n: number }>("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'"))[0].n === n) return;
    if (Date.now() > deadline) throw new Error(`there are not ${n} waiting`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
/** Starts both while the account's row is held, the second once the first waits, and lets them go. */
async function inTurn(id: string, first: () => Promise<string>, second: () => Promise<string>) {
  await other.query("begin");
  let both: Promise<string>[] = [];
  try {
    await other.query("select 1 from users where id = $1 for update", [id]);
    both = [first()]; await waiting(1);
    both.push(second()); await waiting(2);
  } finally { await other.query("commit"); }
  return Promise.all(both);
}
const EXPIRED = "/login?mode=link&error=1";

if (!without) {
  const p = await person();
  const both = await inTurn(p.id, () => one.save(p.email, p.tokens[0], NEW), () => two.save(p.email, p.tokens[0], NEW));
  check("the button pressed twice: both presses end inside", both.every((b) => b === "/home"), both);
  check("and it was saved once", (await user(p.id)).session_version === 1, await user(p.id));
}
if (!without) {
  const p = await person();
  const both = await inTurn(p.id, () => one.save(p.email, p.tokens[0], NEW), () => two.save(p.email, p.tokens[0], THIRD));
  check("two people with one link: the first press counts, the second is told that the link is used", both[0] === "/home" && both[1] === EXPIRED, both);
  check("the first password is the one", !!await one.signIn(p.email, NEW) && !await one.signIn(p.email, THIRD));
}
if (!without) {
  const p = await person(2);
  const both = await inTurn(p.id, () => one.save(p.email, p.tokens[0], NEW), () => two.save(p.email, p.tokens[1], THIRD));
  check("two links at once: the first press counts", both[0] === "/home" && both[1] === EXPIRED && (await user(p.id)).session_version === 1, both);
  check("and the other link was not used up", (await rows("select 1 from verification_tokens where identifier = $1", [p.email])).length === 1);
}
if (!without) {
  const p = await person();
  const both = await inTurn(p.id, () => one.save(p.email, p.tokens[0], NEW), () => two.change(p.device, OLD, THIRD));
  check("saved, then the earlier device changes the password: that does not count", both[0] === "/home" && both[1] === "/settings/account?pw=wrong", both);
  check("the new password stands", !!await one.signIn(p.email, NEW) && !await one.signIn(p.email, THIRD));
}
if (!without) {
  const p = await person();
  const both = await inTurn(p.id, () => two.change(p.device, OLD, THIRD), () => one.save(p.email, p.tokens[0], NEW));
  check("the earlier device changes the password, then saved: the new password stands", both[1] === "/home" && !!await one.signIn(p.email, NEW) && !await one.signIn(p.email, THIRD), both);
}
if (!without) {
  const p = await person();
  const both = await inTurn(p.id, () => one.save(p.email, p.tokens[0], NEW), () => two.move(p.device, OLD, `${p.id}@elsewhere.example`));
  check("saved, then the earlier device asks for another address: none waits", both[1] === "/settings/account?em=wrong" && (await user(p.id)).pending_email === null, both);
}
if (!without) {
  const p = await person();
  await inTurn(p.id, () => two.move(p.device, OLD, `${p.id}@elsewhere.example`), () => one.save(p.email, p.tokens[0], NEW));
  check("the earlier device asks for another address, then saved: none waits", (await user(p.id)).pending_email === null);
}
{
  const p = await person();
  const both = await inTurn(p.id, () => one.save(p.email, p.tokens[0], NEW), () => two.connect(p.device, org));
  check("saved, then the earlier device makes a connection: there is none", both[0] === "/home" && await live(p.id) === 0, both, true);
  if (!without) check("and that device is sent to sign in", both[1] === "/login", both);
}
if (!without) {
  const p = await person();
  const both = await inTurn(p.id, () => two.connect(p.device, org), () => one.save(p.email, p.tokens[0], NEW));
  check("the earlier device makes a connection, then saved: it is revoked", both[0] === "made" && both[1] === "/home" && await live(p.id) === 0, both);
  check("that device is signed out", await two.who(p.device) === "");
  check("and the address is confirmed", (await user(p.id)).confirmed);
}
if (!without) {
  const p = await person();
  await rows("update verification_tokens set expires = now() at time zone 'utc' - interval '1 second' where identifier = $1", [p.email]);
  const before = await user(p.id);
  check("a link that is over changes nothing", await one.save(p.email, p.tokens[0], NEW) === EXPIRED && JSON.stringify(await user(p.id)) === JSON.stringify(before));
}
one.stop(); two.stop();
end();
