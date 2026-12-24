// Temporary: password changes at the same moment, on a PostgreSQL server. Two copies of the site's code take the requests, each with its
// own connections, and a further connection decides who has to wait.
//   atonce.mts pg | neon [<source without the comparison of versions>]
import { checks, Client, HERE, Pool, start, type Driver } from "./harness.mts";

const driver = process.argv[2] as Driver, without = process.argv[3];
const { check, note, end } = checks(`at once, ${driver}${without ? ", control" : ""}`, 15, !!without);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 }), other = new Client({ connectionString: process.env.DATABASE_URL });
await other.connect();
const one = await start(without ?? HERE, driver), two = await start(without ?? HERE, driver);

const OLD = "walk-only-old-1", SAVED = "/settings/account?saved=password", CHANGED = "/login?pw=changed&next=%2Fsettings%2Faccount", WRONG = "/settings/account?pw=wrong";
let made = 0;
async function person() {
  const email = `atonce-${driver}-${Date.now().toString(36)}-${made++}@example.com`;
  const devices = [(await one.register(email, OLD)).session, (await one.login(email, OLD)).session, (await two.login(email, OLD)).session];
  const id = (await one.whoIs(devices[0]))!;
  await pool.query("insert into orgs (id, name, slug) values ('atonce', 'Kaiyue', 'atonce') on conflict do nothing");
  await pool.query("insert into members (id, org_id, user_id, role) values ($1, 'atonce', $1, 'admin')", [id]);
  return {
    id, email, devices, here: devices[1], there: devices[2],
    version: async () => (await pool.query("select session_version as v from users where id = $1", [id])).rows[0].v as number | null,
    /** Which of these passwords sign in. */
    works: async (passwords: string[]) => (await Promise.all(passwords.map((p) => two.login(email, p)))).flatMap((a, i) => (a.session ? [passwords[i]] : [])),
    /** Which of these sign-ins still count, asked of both copies. */
    still: async (sessions: string[]) => { const who = await Promise.all(sessions.flatMap((s) => [one.whoIs(s), two.whoIs(s)])); return who.filter((w) => w === id).length; },
  };
}
async function waiting(n: number) {
  for (const deadline = Date.now() + 10_000; ;) {
    if ((await pool.query("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows[0].n === n) return;
    if (Date.now() > deadline) throw new Error(`there are not ${n} waiting`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
/** Holds the account's row until `run` has everything waiting for it. */
async function held<T>(id: string, run: () => Promise<T>): Promise<T> {
  await other.query("begin");
  try { await other.query("select 1 from users where id = $1 for update", [id]); return await run(); } finally { await other.query("commit"); }
}
type P = Awaited<ReturnType<typeof person>>;
/** Both have checked the old password and wait to write: the first for the row, the second behind it. */
const both = (p: P) => held(p.id, async () => {
  const first = one.change(p.here, OLD, "walk-only-first"); await waiting(1);
  const second = two.change(p.there, OLD, "walk-only-second"); await waiting(2);
  return [first, second] as const;
});
const TWO = ["walk-only-first", "walk-only-second"];

{
  const p = await person(), [first, second] = await Promise.all(await both(p));
  check("two at once: both are written, and the version goes up by two", await p.version() === 2, await p.version());
  check("two at once: the password written last is the one that signs in", (await p.works(TWO)).join() === TWO[1], await p.works(TWO));
  check("two at once: the device that wrote it stays signed in, on its account page", second.to === SAVED && await p.still([second.session]) === 2, second);
  check("two at once: the other device has to sign in again", await p.still([first.session]) === 0, first, first.session !== "");
  check("two at once: and is on its account page or told to use the new password", [SAVED, CHANGED].includes(first.to!), first);
  note(`the device whose password was written over was sent to ${first.to}`);
  check("two at once: every earlier sign-in is over", await p.still(p.devices) === 0, await p.still(p.devices), true);
}
{
  const p = await person();
  await other.query("create or replace function wait_here() returns trigger language plpgsql as $$ begin perform pg_advisory_xact_lock(42); return new; end $$");
  await other.query(`create trigger wait_here before update on users for each row when (old.id = '${p.id}' and old.session_version = 1) execute function wait_here()`);
  await other.query("select pg_advisory_lock(42)");
  let changes: Awaited<ReturnType<typeof both>>;
  try {
    changes = await both(p);
    const first = await changes[0];
    check("one after the other: the first is done and signed in before the second writes", first.to === SAVED && await p.still([first.session]) === 2 && await p.version() === 1, [first, await p.version()]);
  } finally { await other.query("select pg_advisory_unlock(42)"); }
  const [first, second] = await Promise.all(changes);
  await other.query("drop trigger wait_here on users");
  check("one after the other: then the version is two, and the second password signs in", await p.version() === 2 && (await p.works(TWO)).join() === TWO[1], [await p.version(), await p.works(TWO)]);
  check("one after the other: the second device is signed in", second.to === SAVED && await p.still([second.session]) === 2, second);
  check("one after the other: the first one is out at its next request", await p.still([first.session]) === 0, first, true);
}
{
  let counted = true, oneIn = true, last = 0, written = 0;
  const told: Record<string, number> = {}, seen: unknown[] = [];
  for (let round = 0; round < 3; round++) {
    const p = await person(), passwords = [0, 1, 2, 3, 4].map((i) => `walk-only-${round}-${i}`);
    const devices = [...p.devices, (await one.login(p.email, OLD)).session, (await two.login(p.email, OLD)).session];
    const answers = await Promise.all(devices.map((d, i) => (i % 2 ? two : one).change(d, OLD, passwords[i])));
    for (const a of answers) told[a.to!] = (told[a.to!] ?? 0) + 1;
    const version = await p.version(), works = await p.works(passwords), winner = passwords.indexOf(works[0]);
    const wrote = answers.filter((a) => a.to !== WRONG).length;
    written += wrote;
    seen.push([version, works, answers.map((a) => a.to)]);
    counted &&= version === wrote && works.length === 1;
    oneIn &&= answers[winner]?.to === SAVED && await p.still([answers[winner].session]) === 2;
    last += await p.still([...devices, ...answers.filter((a, i) => i !== winner && a.session).map((a) => a.session)]);
  }
  check("five at once, three times: the version goes up once for each password written, and one password signs in", counted && written > 3, seen);
  check("five at once, three times: the device whose password that is stays signed in", oneIn, seen);
  check("five at once, three times: nobody else does", last === 0, last, true);
  note(`where those fifteen were sent: ${JSON.stringify(told)}`);
}
{
  const p = await person();
  const [change, late] = await held(p.id, async () => {
    const change = one.change(p.here, OLD, "walk-only-new"); await waiting(1);
    return [change, await two.login(p.email, OLD)] as const;
  });
  await change;
  check("a sign-in with the old password while the change waits to be written is over once it is", late.session !== "" && await p.still([late.session]) === 0, late, true);
}
const http = await one.overHttp() + await two.overHttp();
check(driver === "neon" ? "every query of the site went over HTTP" : "no query of the site went over HTTP", driver === "neon" ? http > 100 : http === 0, http);
end();
