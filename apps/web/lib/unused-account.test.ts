// "I already have an account" on the page that makes a space: it signs out, and takes away an account that Google or Microsoft made and
// nobody has used. What nobody but its owner can ask for, and what keeps an account.
import "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { db } from "./db";
import * as schema from "./db/schema";
import { agrees, instead, type Person } from "./oauth/test-provider";
import { Browser, online, read, VARIABLES } from "./oauth/test-browser";
import { hashUserPassword } from "./password";
import { LOOSE, POINTING, removeUnused } from "./unused-account";

const { accounts, apiTokens, balances, deckPermissions, decks, generations, invites, members, orgs, productCards, rateLimits, users } = schema;
process.env.RESEND_API_KEY = "fake";
Object.assign(process.env, VARIABLES);
const WORK: Person = { sub: "aaaaaaaa-0000-4000-8000-000000000001", email: "daniel.work@example.com", name: "Daniel" }, OWN = "daniel@example.com", PASSWORD = "old-password";
const REMOVED = "/login?own=removed&by=microsoft", LEFT = "/login?own=left";
let hash: string;
before(async () => {
  await migrated();
  hash = await hashUserPassword(PASSWORD);
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(users).values({ id: "boss", email: "boss@example.com" });
  await db.insert(decks).values({ id: "deck", orgId: "org", ownerId: "boss", title: "Deck", publicTitle: "Deck" } as never);
});
beforeEach(async () => {
  mock.restoreAll(); online(); instead.clear();
  for (const t of [balances, apiTokens, generations, productCards, deckPermissions, members, invites, rateLimits]) await db.delete(t);
  await db.delete(decks).where(sql`id <> 'deck'`); await db.delete(users).where(sql`id <> 'boss'`); await db.delete(orgs).where(sql`id <> 'org'`);
  await db.insert(users).values({ id: "daniel", email: OWN, passwordHash: hash, emailVerified: new Date() });
  await db.insert(members).values({ orgId: "org", userId: "daniel", role: "admin" });
});
async function newcomer(next?: string) {
  const browser = new Browser();
  assert.match((await browser.signIn("microsoft", WORK, { next }))!, /^\//);
  return { browser, id: (await browser.whoIs())! };
}
const there = async (id: string) => (await db.select({ id: users.id }).from(users).where(eq(users.id, id))).length === 1;

test("the page says which address makes the account and what happens, the empty account goes, and the button can be added to the old one at once", async () => {
  const { browser, id } = await newcomer();
  for (const [lang, words] of [["zh", ["正在用 daniel.work@example.com 新建账号。", "我已经有账号", "并删掉这个还没用过的新账号"]], ["en", ["You&#x27;re creating a new account with daniel.work@example.com.", "I already have an account", "deletes this new, unused account"]]] as const) {
    browser.jar.set("lang", lang);
    const { html } = await browser.page("onboarding");
    for (const word of words) assert.ok(html.includes(word), word);
  }
  browser.jar.set("lang", "zh");
  assert.equal(await browser.haveAccount(), `${REMOVED}&next=%2Fsettings%2Faccount`);
  assert.deepEqual([await there(id), await browser.whoIs(), (await db.select().from(accounts)).length], [false, null, 0]);
  assert.match((await browser.page("login", { own: "removed", by: "microsoft" })).html, /刚才用 Microsoft 新建的空账号已经删掉。请用以前的办法登录，再到「个人账号」绑定 Microsoft/);

  await browser.withPassword(OWN, PASSWORD);
  assert.equal((await browser.visit(agrees(await browser.bind("microsoft", PASSWORD), WORK))).to, "/settings/account?saved=linked&by=microsoft");
  const phone = new Browser(); await phone.signIn("microsoft", WORK);
  assert.equal(await phone.whoIs(), "daniel");
});

test("the way to an AI app or an invitation is kept", async () => {
  const connect = "/connect?client_id=https%3A%2F%2Fexample.com%2Fapp&state=a%26b";
  let { browser } = await newcomer(connect);
  const to = await browser.haveAccount({ next: connect });
  assert.deepEqual([read(to).get("own"), read(to).get("next")], ["removed", connect]);
  await db.insert(invites).values({ orgId: "org", email: WORK.email!, token: "tok", role: "rep", expiresAt: new Date(Date.now() + 60_000) });
  ({ browser } = await newcomer("/onboarding?invite=tok"));
  const { html } = await browser.page("onboarding", { invite: "tok" });
  assert.ok(html.includes("正在用 daniel.work@example.com 新建账号") && html.includes("我已经有账号"));
  assert.equal(read(await browser.haveAccount({ token: "tok" })).get("next"), "/onboarding?invite=tok");
  assert.equal(read(await browser.haveAccount({ next: "https://evil.example/" })).get("next"), null);
});

// each of these alone keeps the account; the person is signed out all the same, and told so
const KEEPS: [name: string, use: (id: string) => Promise<unknown>][] = [
  ["a mail link made it, not a provider", (id) => db.update(accounts).set({ session_state: null }).where(eq(accounts.userId, id))],
  ["it has a password", (id) => db.update(users).set({ passwordHash: hash }).where(eq(users.id, id))],
  ["another address waits to be confirmed", (id) => db.update(users).set({ pendingEmail: "x@example.com" }).where(eq(users.id, id))],
  ["it pays", (id) => db.update(users).set({ plan: "paid" }).where(eq(users.id, id))],
  ["it asked for a mail about spending", (id) => db.update(users).set({ monthlyAlertMicros: 1 }).where(eq(users.id, id))],
  ["it is in a space", (id) => db.insert(members).values({ orgId: "org", userId: id, role: "rep" })],
  ["it has an access token", (id) => db.insert(apiTokens).values({ orgId: "org", userId: id, name: "x", prefix: "wd_x", hash: "h" })],
  ["it owns a project", (id) => db.insert(decks).values({ id: "hers", orgId: "org", ownerId: id, title: "D", publicTitle: "D" } as never)],
  ["it has a balance", (id) => db.insert(balances).values({ userId: id } as never)],
  ["it had something written", (id) => db.insert(generations).values({ orgId: "org", userId: id, kind: "slides", status: "ok" } as never)],
  ["it approved a product card", (id) => db.insert(productCards).values({ orgId: "org", model: "C-1", name: "Card", approvedBy: id } as never)],
  ["a project was shared with it", (id) => db.insert(deckPermissions).values({ deckId: "deck", principalKind: "user", principalId: id, level: "view" } as never)],
  ["a personal space was made for it", (id) => db.insert(orgs).values({ id: "own", name: "D", slug: "own", settings: { personalOf: id } } as never)],
];
for (const [name, use] of KEEPS) test(`an account stays, because ${name}`, async () => {
  const { browser, id } = await newcomer();
  await use(id);
  assert.equal(await browser.haveAccount(), LEFT);
  assert.deepEqual([await there(id), await browser.whoIs()], [true, null]);
});

test("an account that was ever in a space stays, also when nothing is left of that", async () => {
  const { browser, id } = await newcomer(), tab = new Browser(); tab.jar = new Map(browser.jar);
  assert.equal(await tab.skipCompany(), "/home");
  await db.delete(members).where(eq(members.userId, id)); await db.delete(orgs).where(sql`id <> 'org'`);
  assert.equal(await browser.haveAccount(), LEFT);
  assert.ok(await there(id));

  await db.delete(users).where(eq(users.id, id));
  await db.insert(invites).values({ orgId: "org", email: WORK.email!, token: "tok", role: "rep", expiresAt: new Date(Date.now() + 60_000) });
  const joined = await newcomer(), { joinTeam } = await import("../app/onboarding/actions"), { form } = await import("./test-session");
  await joined.browser.run(() => joinTeam(form({ token: "tok", myName: "" })));
  await db.delete(members).where(eq(members.userId, joined.id)); await db.delete(invites);
  assert.equal(await joined.browser.haveAccount(), LEFT);
  assert.ok(await there(joined.id));
});

test("only the person who is signed in loses the account, whatever the form says, and only by pressing the button", async () => {
  const { browser, id } = await newcomer(), others = new Browser();
  await others.withPassword(OWN, PASSWORD);
  assert.equal(await others.haveAccount({ userId: id, id, sub: id, email: WORK.email! }), LEFT);
  assert.equal(await new Browser().haveAccount({ userId: id, id }), LEFT);
  assert.deepEqual([await there(id), await there("daniel")], [true, true]);
  await browser.page("onboarding", { own: "removed", haveAccount: "1" });
  assert.ok(await there(id), "opening the page changes nothing");

  // a sign-in that is over: signed out, or from before a new password
  const old = new Map(browser.jar);
  await db.update(users).set({ sessionVersion: 1 }).where(eq(users.id, id));
  assert.equal(await browser.haveAccount(), LEFT);
  assert.equal(await removeUnused(id, 0), null, "and it is looked at again under the lock");
  assert.ok(await there(id));
  browser.jar = old; browser.jar.delete("authjs.session-token");
  assert.equal(await browser.haveAccount(), LEFT);
  assert.ok(await there(id));
});

test("someone at it in another tab when the account goes is told so", async () => {
  const { browser } = await newcomer(), tab = new Browser(); tab.jar = new Map(browser.jar);
  await browser.haveAccount();
  assert.equal(await tab.skipCompany(), "/login?next=%2Fonboarding");
  assert.match((await tab.page("login", { own: "gone" })).html, /role="alert"[^>]*>这个新账号已经在另一个页面里删掉了/);
  for (const own of ["toString", "<b>", "removed"]) assert.doesNotMatch((await tab.page("login", { own })).html, /role="alert"/);
});

test("every column that points at an account is looked at, and every column that holds one without pointing is known", async () => {
  const { rows } = await db.execute(sql`select c.conrelid::regclass::text as t, a.attname as c from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1] where c.contype = 'f' and c.confrelid = 'users'::regclass`) as { rows: { t: string; c: string }[] };
  const pointing = rows.map((r) => `${r.t}.${r.c}`);
  assert.deepEqual(POINTING.map((c) => `${getTableConfig(c.table as PgTable).name}.${c.name}`).sort(), pointing.filter((n) => !/^(accounts|sessions)\./.test(n)).sort());
  assert.ok(pointing.length > 10);
  const tables = Object.values(schema).filter((t) => t instanceof PgTable).map((t) => getTableConfig(t));
  const loose = tables.flatMap((t) => t.columns.map((c) => `${t.name}.${c.name}`)).filter((n) => /user_id$|_by$|owner|principal_id$/.test(n) && !pointing.includes(n));
  const looked = LOOSE("x").map(([t]) => getTableConfig(t).name);
  assert.deepEqual(loose.map((n) => n.split(".")[0]).sort(), looked.filter((t) => t !== "orgs").sort());
});
