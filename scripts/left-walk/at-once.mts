// Temporary: removing a member through the site's own actions, routes and database code, on a PostgreSQL server with several connections.
// Mail and robots are answered by a server of this script's own; fetch goes nowhere else.
import { actAs, form } from "../../apps/web/lib/test-session";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { and, eq, isNull } from "drizzle-orm";
import { run } from "./harness.mts";

const got: { to: string; text: string }[] = [];
const receiver = createServer((req, res) => {
  let text = "";
  req.setEncoding("utf8").on("data", (d) => { text += d; }).on("end", () => {
    const key = new URL(req.url!, "http://x").searchParams.get("key");
    got.push(key ? { to: key, text } : { to: [JSON.parse(text).to].flat().join(), text: JSON.parse(text).text });
    res.writeHead(200, { "content-type": "application/json" }).end('{"id":"1","errcode":0}');
  });
});
await new Promise<void>((done) => receiver.listen(0, "127.0.0.1", done));
const here = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
process.env.RESEND_API_KEY = "fake";
process.env.RESEND_BASE_URL = here;
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = new URL(url instanceof Request ? url.url : String(url));
  if (u.hostname === "qyapi.weixin.qq.com") return realFetch(here + u.pathname + u.search, init);
  if (u.origin !== here) throw new Error(`nothing may be sent to ${u.origin}`);
  return realFetch(url, init);
}) as typeof fetch;

const { db } = await import("../../apps/web/lib/db/index");
const { apiTokens, members, notifyChannels } = await import("../../apps/web/lib/db/schema");
const { membershipForToken } = await import("../../apps/web/lib/api-auth");
const { all, company, companyRobot, robot } = await import("./seed.mts");
const settings = await import("../../apps/web/app/(admin)/settings/actions"), { createApiToken } = await import("../../apps/web/app/(admin)/settings/token-actions");
const { joinTeam } = await import("../../apps/web/app/onboarding/actions");
const page = await import("../../apps/web/app/p/[slug]/route"), visit = await import("../../apps/web/app/p/[slug]/visit/route");
const { Client } = createRequire(new URL("../../apps/web/package.json", import.meta.url))("pg") as typeof import("pg");
type Company = Awaited<ReturnType<typeof company>>;

/** The parts and how many checks each has. With names of parts as arguments only those run. */
const PARTS = { removed: 4, fails: 13, "two admins": 2, kept: 3, between: 1, race: 2, made: 4, "made race": 1 };
type Part = keyof typeof PARTS;
const chosen = (process.argv.length > 2 ? process.argv.slice(2) : Object.keys(PARTS)) as Part[];
const EXPECTED = chosen.reduce((n, p) => n + PARTS[p], 0);
let ran = 0, passed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} at once: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
const note = (what: string) => console.log(`note at once: ${what}`);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const tally = (list: string[]) => list.reduce<Record<string, number>>((n, x) => ({ ...n, [x]: (n[x] ?? 0) + 1 }), {});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Connections of the script's own: one to hold locks from, and one to see who waits, since a transaction sees the activity only as it was at first. */
const other = new Client({ connectionString: process.env.DATABASE_URL }), watcher = new Client({ connectionString: process.env.DATABASE_URL });
await other.connect();
await watcher.connect();
const until = async (what: string, count: number, sql: string) => {
  for (const end = Date.now() + 15_000; Date.now() < end; await pause(10)) if ((await watcher.query(sql)).rows[0].n >= count) return;
  throw new Error(`not seen: ${what}`);
};
const WAITING = "select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'";
const waiting = (n: number) => until(`${n} waiting for a lock`, n, WAITING);

let made = 0;
const fresh = () => company(`w${Date.now().toString(36)}${made++}`, "zh");
const remove = (c: Company, by: "boss" | "boss2" = "boss") => actAs(c.id(by), () => settings.removeMember(c.a.org, form({ memberId: c.a.lin })));

/** What is gone, or changed, of all that both companies had, and what is new. */
async function changes(c: Company, was: Record<string, string[]>) {
  const now = await all(c), diff = (a: Record<string, string[]>, b: Record<string, string[]>) => Object.fromEntries(Object.keys(a).map((t) => [t, a[t].filter((r) => !b[t].includes(r)).map((r) => JSON.parse(r))]));
  return { gone: diff(was, now), added: diff(now, was) };
}
/** Exactly what removing Lin from company a takes: nothing less, and nothing of anyone else's. */
function onlyRemoved(c: Company, { gone, added }: Awaited<ReturnType<typeof changes>>) {
  const { org, secret } = c.a, lin = c.id("lin");
  const revoked = added.api_tokens.map((t) => [t.orgId, t.userId, Boolean(t.revokedAt)]);
  return same(gone.members.map((r) => r.id), [c.a.lin]) && same(gone.department_members.map((r) => [r.departmentId, r.userId]).sort(), [[`${org}-old`, lin], [`${org}-sales`, lin]])
    && same(gone.deck_permissions.map((r) => [r.deckId, r.principalId]), [[secret, lin]]) && same(gone.notify_channels.map((r) => [r.orgId, r.userId, r.type]).sort(), [[org, lin, "email"], [org, lin, "wecom"]])
    && same(gone.api_tokens.map((r) => [r.orgId, r.userId]), [[org, lin]]) && same(revoked, [[org, lin, true]]) && !gone.decks.length && !gone.publications.length
    && Object.entries(added).every(([t, rows]) => t === "api_tokens" || !rows.length);
}
const mailOff = async (c: Company) => { for (const o of [c.a, c.b]) await actAs(c.id("lin"), () => settings.toggleEmail(o.org, form({}))); };
const tokenWorks = async (o: Company["a"], who: "lin" | "rep") => Boolean(await membershipForToken(`Bearer ${o.tokenOf(who)}`));

const SITE = "http://localhost:3000", headers = () => new Headers({ host: "localhost:3000" });
const openPage = async (slug: string) => (await (await run(page.GET, `${SITE}/p/${slug}`, { slug }, { method: "GET", headers: headers() })).res.text()).match(/"visit":"([^"]+)"/)?.[1] ?? "";
/** A visitor's first report, and all that was sent because of it. */
async function opened(slug: string, token: string) {
  const { res, after } = await run(visit.POST, `${SITE}/p/${slug}/visit`, { slug }, { method: "POST", headers: headers(), body: JSON.stringify({ token, vid: "device", v: 1, src: "direct", lang: "en", ev: [{ t: "open", ts: Date.now() }] }) });
  await after;
  return res.status;
}

/* One: what a removal takes, and what it leaves. */
if (chosen.includes("removed")) {
  const c = await fresh(), link = await c.a.link("offer");
  await companyRobot(c.a.org); await mailOff(c);
  const was = await all(c), { to } = await remove(c), diff = await changes(c, was);
  check("removed: the membership, both departments, the grant, the robot, the mail switch and the token are gone", onlyRemoved(c, diff) && to?.pathname === "/settings", [to, diff]);
  check("removed: the project is still there, still theirs, and its link still opens", !diff.gone.decks.length && !diff.gone.publications.length && Boolean(await openPage(link.slug)), diff.gone.decks);
  const works = [await tokenWorks(c.a, "lin"), await tokenWorks(c.b, "lin"), await tokenWorks(c.a, "rep")];
  check("removed: their token here is dead, the one of the other company and a colleague's are not", same(works, [false, true, true]), works);
  check("removed: nothing changed in the other company", Object.values(diff).every((d) => Object.values(d).flat().every((r) => !JSON.stringify(r).includes(c.b.org))), diff);
}

/* Two: a removal that fails on the way, at each of its steps and at the very end. */
if (chosen.includes("fails")) {
  const c = await fresh();
  await mailOff(c);
  const was = await all(c);
  await other.query("create or replace function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$");
  for (const [table, on] of [["members", "delete"], ["api_tokens", "update"], ["department_members", "delete"], ["deck_permissions", "delete"], ["notify_channels", "delete"], ["the end", ""]]) {
    await other.query(on ? `create trigger refuse before ${on} on ${table} for each row execute function refuse()` : "create constraint trigger refuse after delete on members deferrable initially deferred for each row execute function refuse()");
    const failed = await remove(c).then(() => "went through", (e) => String(e?.cause ?? e));
    await other.query(`drop trigger refuse on ${on ? table : "members"}`);
    check(`fails at ${table}: the admin is not told that it worked`, failed.includes("refused"), failed);
    const { gone, added } = await changes(c, was);
    check(`fails at ${table}: nothing is lost`, [gone, added].every((d) => Object.values(d).every((rows) => !rows.length)), [gone, added]);
  }
  // starts over with someone whole, so that what follows does not depend on what was kept above
  const d = await fresh();
  await mailOff(d);
  const before = await all(d);
  await remove(d);
  check("after the failures a removal works", onlyRemoved(d, await changes(d, before)), await changes(d, before));
}

/* Three: two admins remove the same person. Both are held at the membership's row, so that they are there at once. */
if (chosen.includes("two admins")) {
  const ROUNDS = 10, wrong: unknown[] = [];
  let ends: unknown[] = [];
  for (let i = 0; i < ROUNDS; i++) {
    const c = await fresh();
    await mailOff(c);
    const was = await all(c);
    await other.query("begin");
    await other.query("select 1 from members where id = $1 for update", [c.a.lin]);
    const both = Promise.allSettled([remove(c), remove(c, "boss2")]);
    try { await waiting(2); } finally { await other.query("commit"); }
    ends = [...ends, ...(await both).map((r) => (r.status === "fulfilled" ? r.value.to?.pathname : String(r.reason)))];
    const diff = await changes(c, was);
    if (!onlyRemoved(c, diff)) wrong.push(diff);
  }
  check(`two admins at once, ${ROUNDS} times: both get back to the settings`, ends.length === 2 * ROUNDS && ends.every((e) => e === "/settings"), ends);
  check(`two admins at once, ${ROUNDS} times: it is one removal, no more and no less`, !wrong.length, wrong);
}

/* Four: a visitor opens a project of theirs meanwhile. What may be sent is one of two things. */
const LINE = "这位同事已不在公司，所以提醒发给管理员。";
function outcome(c: Company, sent: typeof got) {
  const to = sent.map((s) => s.to).sort(), admins = [c.email("boss"), c.email("boss2")].sort();
  if (same(to, [`${c.a.org}-lin`, c.email("lin")].sort()) && !sent.some((s) => s.text.includes(LINE))) return "still there: mail and robot of the owner";
  if (same(to, admins) && sent.every((s) => s.text.includes(LINE))) return "gone: mail to the admins, with the line";
  return `neither: ${to}`;
}
// The removal stops at its last step, all of it done and none of it kept yet, for as long as the script holds the key.
const STOP = 4711;
await other.query(`create or replace function stop() returns trigger language plpgsql as $$ begin perform pg_advisory_xact_lock(${STOP}); return old; end $$`);
await other.query(`create or replace function stop_alone() returns trigger language plpgsql as $$ begin lock table notify_channels in access exclusive mode; perform pg_advisory_xact_lock(${STOP}); return old; end $$`);
async function stopped(c: Company, how: "stop" | "stop_alone", meanwhile: () => Promise<unknown>, afterwards: () => Promise<unknown> = async () => {}) {
  await other.query("select pg_advisory_lock($1)", [STOP]);
  await other.query(`create trigger stop before delete on notify_channels for each row execute function ${how}()`);
  let removal: Promise<unknown> | undefined;
  try {
    removal = remove(c);
    removal.catch(() => {});
    await until("the removal at its last step", 1, "select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event = 'advisory'");
    await meanwhile();
  } finally { await other.query("select pg_advisory_unlock($1)", [STOP]); }
  await removal;
  await afterwards();
  await other.query("drop trigger stop on notify_channels");
}
if (chosen.includes("kept")) {
  const c = await fresh(), first = await c.a.link("first"), then = await c.a.link("then"), was = await all(c);
  const tokens = [await openPage(first.slug), await openPage(then.slug)], seen: string[] = [];
  await stopped(c, "stop", async () => { got.length = 0; await opened(first.slug, tokens[0]); seen.push(outcome(c, got)); }, async () => { got.length = 0; await opened(then.slug, tokens[1]); seen.push(outcome(c, got)); });
  check("opened before the removal is kept: the owner hears of it, by mail and robot", seen[0]?.startsWith("still there"), seen);
  check("opened after it is kept: the admins do, with the line, and the owner does not", seen[1]?.startsWith("gone"), seen);
  const { gone } = await changes(c, was);
  check("and the removal is whole", gone.members.length === 1 && gone.notify_channels.length === 1 && gone.department_members.length === 2, gone);
}
if (chosen.includes("between")) {
  // The alert is held where it reads the channels until the removal is kept: what it read before that and what it reads after must not mix.
  const c = await fresh(), link = await c.a.link("between"), token = await openPage(link.slug);
  await mailOff(c);
  let opening: Promise<unknown> = Promise.resolve();
  got.length = 0;
  await stopped(c, "stop_alone", async () => { opening = opened(link.slug, token); await waiting(2); await pause(500); }, () => opening);
  check("kept while the alert looks up who to tell: someone who had turned mail off gets none, the admins do", outcome(c, got).startsWith("gone"), got);
}
if (chosen.includes("race")) {
  const ROUNDS = 32, ends: string[] = [], statuses: number[] = [], recorded: number[] = [], whole: boolean[] = [];
  for (let i = 0; i < ROUNDS; i++) {
    const c = await fresh(), link = await c.a.link("race"), token = await openPage(link.slug), was = await all(c);
    got.length = 0;
    // The opening starts from 10 ms before the removal to 20 ms after it.
    const wait = (i % 16) * 2 - 10;
    const [status] = await Promise.all([pause(Math.max(0, wait)).then(() => opened(link.slug, token)), pause(Math.max(0, -wait)).then(() => remove(c))]);
    ends.push(outcome(c, got)); statuses.push(status);
    recorded.push((await other.query("select count(*)::int as n from visits v join publications p on p.id = v.publication_id where p.slug = $1", [link.slug])).rows[0].n);
    const { gone } = await changes(c, was);
    whole.push(gone.members.length === 1 && gone.department_members.length === 2 && gone.deck_permissions.length === 1 && gone.notify_channels.length === 1 && !gone.decks.length);
  }
  check(`opened at the same moment, ${ROUNDS} times: always one of the two, whole`, ends.every((e) => !e.startsWith("neither")), tally(ends));
  check(`opened at the same moment, ${ROUNDS} times: the visit is recorded and the removal is whole`, statuses.every((s) => s === 200) && recorded.every((n) => n === 1) && whole.every(Boolean), [tally(statuses.map(String)), recorded, whole]);
  note(`what came of the ${ROUNDS}: ${JSON.stringify(tally(ends))}`);
}

/* Five: they make a token or a robot meanwhile. That one can stay behind is known and only written down here; that it is of no use is checked. */
const FRESH_ROBOT = (c: Company) => robot(`${c.a.org}-new`);
const makeToken = async (c: Company) => { const { value } = await actAs(c.id("lin"), () => createApiToken(c.a.org, "made meanwhile")); return value?.ok ? value.token : ""; };
const makeRobot = (c: Company) => actAs(c.id("lin"), () => settings.addChannel(c.a.org, form({ type: "wecom", webhook: FRESH_ROBOT(c), scope: "me" })));
async function leftBehind(c: Company) {
  const tokens = await db.select().from(apiTokens).where(and(eq(apiTokens.orgId, c.a.org), eq(apiTokens.userId, c.id("lin")), isNull(apiTokens.revokedAt)));
  const robots = await db.select().from(notifyChannels).where(and(eq(notifyChannels.orgId, c.a.org), eq(notifyChannels.userId, c.id("lin"))));
  return { tokens: tokens.length, robots: robots.length };
}
if (chosen.includes("made")) {
  const c = await fresh(), link = await c.a.link("after"), token = await openPage(link.slug);
  let made = "";
  await stopped(c, "stop", async () => { made = await makeToken(c); await makeRobot(c); });
  const left = await leftBehind(c), alive = Boolean(made && await membershipForToken(`Bearer ${made}`));
  note(`made while the removal was at its last step: ${left.tokens} token and ${left.robots} robot stay behind`);
  check("a token left behind lets nobody in", Boolean(made) && !alive, [made.length, alive]);
  got.length = 0;
  await opened(link.slug, token);
  check("a robot left behind gets nothing", outcome(c, got).startsWith("gone"), got);
  const asked = await makeToken(c).catch(String), robotAfter = await makeRobot(c), now = await leftBehind(c);
  check("once removed they cannot make another", asked === "" && Boolean(robotAfter.to?.search.includes("space.left")) && same(now, left), [robotAfter.to, now, left]);

  const { to } = await actAs(c.id("boss"), () => settings.invite(c.a.org, form({ email: c.email("lin"), role: "rep" })));
  const invite = new URL(to!.searchParams.get("link")!).searchParams.get("invite")!;
  await actAs(c.id("lin"), () => joinTeam(form({ token: invite, myName: "Lin Wei" })));
  const back = await db.select().from(members).where(and(eq(members.orgId, c.a.org), eq(members.userId, c.id("lin"))));
  const old = await tokenWorks(c.a, "lin");
  check("asked back, the token they had before stays dead", back.length === 1 && !old, [back.length, old]);
  note(`asked back, what stayed behind: the token ${await membershipForToken(`Bearer ${made}`) ? "works again" : "does not work"}, ${(await leftBehind(c)).robots} robot is theirs again`);
}
if (chosen.includes("made race")) {
  const ROUNDS = 32, left: string[] = [], alive: boolean[] = [];
  for (let i = 0; i < ROUNDS; i++) {
    const c = await fresh(), wait = (i % 16) * 2 - 10;
    const [made] = await Promise.all([
      pause(Math.max(0, wait)).then(() => Promise.all([makeToken(c), makeRobot(c)])).then(([t]) => t), pause(Math.max(0, -wait)).then(() => remove(c)),
    ]);
    const l = await leftBehind(c);
    left.push(`${l.tokens} token, ${l.robots} robot`); alive.push(Boolean(made && await membershipForToken(`Bearer ${made}`)));
  }
  check(`made at the same moment, ${ROUNDS} times: no token lets them in`, alive.length === ROUNDS && !alive.some(Boolean), alive);
  note(`left behind in the ${ROUNDS}: ${JSON.stringify(tally(left))}`);
}

console.log(`checks (at once): expected ${EXPECTED}, ran ${ran}, passed ${passed}`);
process.exit(ran === EXPECTED && passed === EXPECTED ? 0 : 1);
