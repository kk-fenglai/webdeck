// What a person is told when the database breaks off: the site's own actions and pages on a real database whose connection
// is lost right after it committed (nobody knows), or before (nothing was saved).
import { actAs, form, shown } from "./test-session";
import { COMMIT } from "./db/relay";
import { migrated, relay } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import type { ReactNode } from "react";
import { db } from "./db";
import { apiTokens, decks, deckVersions, invites, members, orgs, users, verificationTokens } from "./db/schema";
import { DICT } from "./i18n/dict";
import { msg, sentence } from "./i18n/errors";
import { hashUserPassword, verifyUserPassword } from "./password";
import { newReset } from "./password-reset";

const EMAIL = "lin@example.com", OLD = "old-password", NEW = "new-password", ACCOUNT = "/settings/account";
const REFRESH = sentence("zh", msg("save.unknown"));
const TRY = "和数据库的连接断了，不能确定新密码有没有保存。请用新密码登录试一下；提示密码不正确，就是没有保存，请再设一次。";
const NOT_YOU = "现在不能登录，是 Allpage 这边出了问题，不是密码不对。请稍后再试。";
const HTML = "<!DOCTYPE html><html lang=\"en\"><head><title>Offer</title></head><body><p>Hello</p></body></html>";

let account: typeof import("../app/(admin)/settings/account/actions");
let tokens: typeof import("../app/(admin)/settings/token-actions");
let login: typeof import("../app/(auth)/login/actions");
let loginPage: typeof import("../app/(auth)/login/page").default;
let firstLink: typeof import("../app/api/account/first-link/route");
let onboarding: typeof import("../app/onboarding/actions");
let onboardingPage: typeof import("../app/onboarding/page").default;
let pages: typeof import("../app/(admin)/pages/actions");
let connector: typeof import("./connector/pages");
let server: typeof import("./i18n/server");
let tenant: typeof import("./tenant");
let oldHash: string, logs: string[] = [];
before(async () => {
  await migrated();
  [account, tokens, login, { default: loginPage }, firstLink, onboarding, { default: onboardingPage }, pages, connector, server, tenant] = await Promise.all([
    import("../app/(admin)/settings/account/actions"), import("../app/(admin)/settings/token-actions"), import("../app/(auth)/login/actions"), import("../app/(auth)/login/page"),
    import("../app/api/account/first-link/route"), import("../app/onboarding/actions"), import("../app/onboarding/page"), import("../app/(admin)/pages/actions"),
    import("./connector/pages"), import("./i18n/server"), import("./tenant"),
  ]);
  oldHash = await hashUserPassword(OLD);
});
beforeEach(async () => {
  mock.restoreAll();
  relay.fault = null;
  logs = [];
  mock.method(console, "error", (...line: unknown[]) => { logs.push(line.join(" ")); });
  await db.delete(orgs); await db.delete(users); await db.delete(verificationTokens);
  await db.insert(users).values({ id: "lin", email: EMAIL, name: "Lin", passwordHash: oldHash, emailVerified: new Date() });
});
const inCompany = async () => {
  const [org] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
  const [member] = await db.insert(members).values({ orgId: "org", userId: "lin", role: "admin" }).returning();
  const [user] = await db.select().from(users);
  return { org, member, user: { ...user, email: EMAIL } };
};

const as = <T>(run: () => Promise<T>, more: Parameters<typeof actAs>[2] = {}) => actAs("lin", run, { cookies: { lang: "zh" }, ...more });
/** The database does what `run` asks for, and its connection is lost before it says so. */
async function lost<T>(run: () => Promise<T>): Promise<T> {
  relay.fault = { how: "cut", on: COMMIT };
  try { return await run(); } finally { relay.fault = null; }
}
/** The connection is lost at a statement like `on`, so nothing is committed. */
async function refused<T>(on: RegExp, run: () => Promise<T>): Promise<T> {
  relay.fault = { how: "cut", on };
  try { return await run(); } finally { relay.fault = null; }
}
const address = (to?: URL) => (to ? to.pathname + to.search : undefined);
const passwordIs = async (password: string) => verifyUserPassword(password, (await db.select().from(users))[0].passwordHash!);
const spaces = async () => (await db.select().from(members).where(eq(members.userId, "lin"))).length;
async function signInPageSays(to: URL, words: string) {
  assert.equal(to.pathname, "/login");
  const { value } = await actAs("", () => loginPage({ searchParams: Promise.resolve(Object.fromEntries(to.searchParams)) }), { session: "", cookies: { lang: "zh" } });
  assert.ok(shown(value as ReactNode).includes(words), "the sign-in page does not say it");
}

test("a changed password nobody is sure of: signed out, told to try it, and it works", async () => {
  await inCompany();
  const { to, session } = await lost(() => as(() => account.setPassword(form({ current: OLD, password: NEW, confirm: NEW }))));
  assert.equal(session, "");
  await signInPageSays(to!, TRY);
  assert.equal(to!.searchParams.get("next"), ACCOUNT);
  const again = await actAs("", () => login.passwordLogin(null, form({ email: EMAIL, password: NEW, next: ACCOUNT })), { session: "" });
  assert.equal(address(again.to), ACCOUNT);
});

test("a password that was certainly not changed is not said to be unsure", async () => {
  await inCompany();
  await assert.rejects(refused(/update "users"/, () => as(() => account.setPassword(form({ current: OLD, password: NEW, confirm: NEW })))));
  assert.ok(await passwordIs(OLD));
});

test("a password set by a mailed link, nobody is sure: told to try it", async () => {
  const token = (await newReset(EMAIL))!;
  const { to } = await lost(() => as(() => login.setNewPassword(null, form({ token, password: NEW, confirm: NEW, next: "/home" })), { session: "" }));
  await signInPageSays(to!, TRY);
  assert.ok(await passwordIs(NEW));
});

test("the first password of an account that a link hands over, nobody is sure: told to try it", async () => {
  await db.update(users).set({ emailVerified: null });
  await db.insert(verificationTokens).values({ identifier: EMAIL, expires: new Date(Date.now() + 60_000), token: createHash("sha256").update(`t${process.env.AUTH_SECRET}`).digest("hex") });
  const { value } = await lost(() => as(() => firstLink.POST(new NextRequest("http://localhost:3000/api/account/first-link", { method: "POST", body: form({ email: EMAIL, token: "t", next: "/home", password: NEW, confirm: NEW }) })), { session: "" }));
  await signInPageSays(new URL(value!.headers.get("location")!, "http://localhost:3000"), TRY);
  assert.ok(await passwordIs(NEW));
});

test("a sign-in that the database does not answer is not called a wrong password; a wrong one still is", async () => {
  const signIn = (password: string) => actAs("", () => login.passwordLogin(null, form({ email: EMAIL, password })), { session: "" });
  assert.equal((await refused(/"password_hash".* from "users"/, () => signIn(OLD))).value?.error, NOT_YOU);
  assert.equal((await signIn("something-else")).value?.error, "邮箱或密码不正确。");
});

test("a company nobody is sure of: the form keeps what was typed, and a second press makes no second company", async () => {
  const press = () => as(() => onboarding.createCompany(null, form({ name: "Kaiyue", companyName: "Kaiyue Ltd", myName: "Lin" })));
  assert.deepEqual((await lost(press)).value, { error: REFRESH, name: "Kaiyue", companyName: "Kaiyue Ltd", myName: "Lin" });
  assert.equal(address((await press()).to), "/home");
  assert.equal(await spaces(), 1);
});

test("a personal space nobody is sure of: refreshing the page leads into it, and a second press makes no second one", async () => {
  const press = () => as(() => onboarding.skipCompany(form({ myName: "Lin" })));
  assert.equal(address((await lost(press)).to), "/onboarding?unsure=1");
  const open = () => as(() => onboardingPage({ searchParams: Promise.resolve({ unsure: "1" }) }));
  assert.equal(address((await open()).to), "/home");
  assert.equal(address((await press()).to), "/home");
  assert.equal(await spaces(), 1);
  await db.delete(orgs); // had it not been saved
  assert.ok(shown((await open()).value as ReactNode).includes(REFRESH));
});

test("an invitation nobody is sure was accepted: its page tells whether one belongs to the team", async () => {
  await db.insert(orgs).values({ id: "team", name: "Team", slug: "team" });
  await db.insert(invites).values({ orgId: "team", email: EMAIL, role: "rep", token: "i" });
  const { to } = await lost(() => as(() => onboarding.joinTeam(form({ token: "i", myName: "Lin" }))));
  assert.equal(address(to), "/onboarding?invite=i&unsure=1");
  const { value } = await as(() => onboardingPage({ searchParams: Promise.resolve({ invite: "i", unsure: "1" }) }));
  assert.ok(shown(value as ReactNode).join().includes("你已经是 Team 的成员"));
  assert.equal(await spaces(), 1);
});

test("a form, a new page, an imported page and an access key nobody is sure of say so in the same words", async () => {
  await inCompany();
  const { value: started } = await lost(() => as(() => pages.startPage("org", { title: "Offer" })));
  assert.deepEqual(started, { error: msg("save.unknown") });
  const [deck] = await db.select().from(decks);
  const { value: saved } = await lost(() => as(() => pages.updatePageInfo(deck.id, { title: { was: "Offer", now: "Autumn" } })));
  assert.deepEqual(saved, { ok: false, error: msg("save.unknown") });
  assert.equal((await db.select().from(decks))[0].title, "Autumn");
  assert.deepEqual((await lost(() => as(() => pages.importPage("org", { html: HTML })))).value, { error: msg("save.unknown") });
  assert.deepEqual((await lost(() => as(() => tokens.createApiToken("org", "Claude")))).value, { ok: false, error: msg("save.unknown") });
  assert.equal((await db.select().from(apiTokens)).length, 1);
});

test("a page an AI app made and nobody is sure of: it stays, and the app is told where to look before it makes another", async () => {
  const m = await inCompany();
  const make = (kind: "page" | "slides") => connector.createPage(m, kind === "page" ? { kind, title: "Offer", html: HTML } : { kind, title: "Offer", slides: ["# Offer"] });
  await assert.rejects(refused(/insert into "deck_versions"/, () => make("page")), (e: Error) => e.name !== "ConnectorError");
  assert.equal((await db.select().from(decks)).length, 0, "certainly not saved, so nothing is left");
  // a free page is committed twice: itself, then its content
  for (const [kind, commit, html] of [["page", 1, null], ["page", 2, HTML], ["slides", 1, undefined]] as const) {
    let n = 0;
    relay.meanwhile = { on: COMMIT, run: async () => { if (++n === commit) relay.fault = { how: "cut", on: COMMIT }; } };
    const said = await make(kind).then(() => "", (e: Error) => e.message).finally(() => { relay.meanwhile = relay.fault = null; });
    const [deck, ...others] = await db.select().from(decks);
    assert.equal(others.length, 0);
    assert.match(said, /Do not create it again yet/);
    assert.ok(said.includes(deck.id));
    const read = await connector.readPage(m, deck.id, async () => false) as { html?: string | null };
    assert.equal(read.html, html);
    await db.delete(decks);
  }
});

test("an update from an AI app nobody is sure of is not said to have saved nothing", async () => {
  const m = await inCompany();
  const { id, revision } = await connector.createPage(m, { kind: "page", title: "Offer", html: HTML });
  await assert.rejects(lost(() => connector.updatePage(m, { id, revision, html: HTML.replace("Hello", "Bye") })), (e: Error) => !/Nothing was saved/.test(e.message));
  assert.equal((await db.select().from(deckVersions)).length, 2);
});

test("a database that does not answer never makes anybody signed out", async () => {
  await inCompany();
  for (const ask of [tenant.currentUser, tenant.requireMembership] as (() => Promise<unknown>)[]) await assert.rejects(refused(/from "users"/, () => as(ask)));
});

test("a page whose language cannot be looked up opens in the browser's, and the log says so", async () => {
  await db.update(users).set({ lang: "en" });
  const lang = () => as(server.getLang, { cookies: {}, headers: { "accept-language": "zh-CN" } });
  assert.equal((await lang()).value, "en");
  assert.equal((await refused(/from "users"/, lang)).value, "zh");
  assert.match(logs.join(), /language/);
});

test("the new sentences exist in English", () => {
  for (const words of [TRY, NOT_YOU]) assert.ok(DICT[words]);
  assert.match(sentence("en", msg("save.unknown")), /refresh the page/);
});
