// What a person is told when the database breaks off: the site's own actions and pages on a real database whose connection
// is lost right after it committed (nobody knows), or before (nothing was saved).
import "./extract/test-reader";
import { actAs, form, shown } from "./test-session";
import { COMMIT } from "./db/relay";
import { migrated, relay } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { BlockList, type AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import type { ReactNode } from "react";
import { db } from "./db";
import { accounts, apiTokens, decks, deckTranslations, deckValues, deckVersions, invites, knowledgeFiles, members, orgs, users, verificationTokens } from "./db/schema";
import { newToken } from "./api-tokens";
import { DICT } from "./i18n/dict";
import { errorInUrl, msg, sentence } from "./i18n/errors";
import { markOf } from "./slides/draft";
import { hashUserPassword, verifyUserPassword } from "./password";
import { newReset } from "./password-reset";

const EMAIL = "lin@example.com", OLD = "old-password", NEW = "new-password", ACCOUNT = "/settings/account";
const REFRESH = sentence("zh", msg("save.unknown"));
const CHECK = sentence("zh", msg("step.unknown"));
const TRY = "和数据库的连接断了，不能确定新密码有没有保存。请用新密码登录试一下；提示密码不正确，就是没有保存，请再设一次。";
const NOT_YOU = "现在不能登录，是 Allpage 这边出了问题，不是密码不对。请稍后再试。";
const HTML = "<!DOCTYPE html><html lang=\"en\"><head><title>Offer</title></head><body><p>Hello</p></body></html>";

let account: typeof import("../app/(admin)/settings/account/actions");
let balance: typeof import("../app/(admin)/settings/balance/actions");
let tokens: typeof import("../app/(admin)/settings/token-actions");
let login: typeof import("../app/(auth)/login/actions");
let loginPage: typeof import("../app/(auth)/login/page").default;
let firstLink: typeof import("../app/api/account/first-link/route");
let onboarding: typeof import("../app/onboarding/actions");
let onboardingPage: typeof import("../app/onboarding/page").default;
let pages: typeof import("../app/(admin)/pages/actions");
let slides: typeof import("../app/(admin)/slides/actions");
let knowledge: typeof import("../app/(admin)/knowledge/actions");
let mcpFiles: typeof import("../app/api/mcp/files/route");
let oauthCallback: typeof import("./oauth/callback");
let oauthProviders: typeof import("./oauth/providers");
let connector: typeof import("./connector/pages");
let server: typeof import("./i18n/server");
let tenant: typeof import("./tenant");
let oldHash: string, logs: string[] = [];
before(async () => {
  await migrated();
  [account, balance, tokens, login, { default: loginPage }, firstLink, onboarding, { default: onboardingPage }, pages, connector, server, tenant, slides, knowledge, mcpFiles, oauthCallback, oauthProviders] = await Promise.all([
    import("../app/(admin)/settings/account/actions"), import("../app/(admin)/settings/balance/actions"), import("../app/(admin)/settings/token-actions"), import("../app/(auth)/login/actions"), import("../app/(auth)/login/page"),
    import("../app/api/account/first-link/route"), import("../app/onboarding/actions"), import("../app/onboarding/page"), import("../app/(admin)/pages/actions"),
    import("./connector/pages"), import("./i18n/server"), import("./tenant"), import("../app/(admin)/slides/actions"),
    import("../app/(admin)/knowledge/actions"), import("../app/api/mcp/files/route"), import("./oauth/callback"), import("./oauth/providers"),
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

test("a personal space nobody is sure of: the form keeps what was typed, refreshing the page leads into the space, and a second press makes no second one", async () => {
  const press = () => as(() => onboarding.createCompany(null, form({ skip: "1", name: "Kaiyue", companyName: "", myName: "Lin Wei" })));
  assert.deepEqual((await lost(press)).value, { error: REFRESH, name: "Kaiyue", companyName: "", myName: "Lin Wei" });
  assert.equal((await db.select().from(orgs))[0].settings.personalOf, "lin", "not the company named in the form");
  const open = () => as(() => onboardingPage({ searchParams: Promise.resolve({}) }));
  assert.equal(address((await open()).to), "/home");
  assert.equal(address((await press()).to), "/home");
  assert.equal(await spaces(), 1);
});

test("an invitation nobody is sure was accepted: its page tells whether one belongs to the team", async () => {
  await db.insert(orgs).values({ id: "team", name: "Team", slug: "team" });
  await db.insert(invites).values({ orgId: "team", email: EMAIL, role: "rep", token: "i" });
  const { to } = await lost(() => as(() => onboarding.joinTeam(form({ token: "i", myName: "Lin" }))));
  assert.equal(address(to), "/onboarding?invite=i&unsure=1");
  const { value } = await as(() => onboardingPage({ searchParams: Promise.resolve({ invite: "i", unsure: "1" }) }));
  assert.ok(shown(value as ReactNode).join().includes("你已经是 Team 的成员"));
  assert.equal(await spaces(), 1);
  await db.delete(members); // had it not been saved
  await db.update(invites).set({ acceptedAt: null });
  const words = shown((await as(() => onboardingPage({ searchParams: Promise.resolve({ invite: "i", unsure: "1" }) }))).value as ReactNode);
  assert.ok(words.includes(CHECK) && !words.join().includes("复制"), "the name typed is gone, so nothing asks to copy it");
});

test("a form, a new page and an imported page nobody is sure of say so in the same words; an access key says what to do about it", async () => {
  await inCompany();
  const { value: started } = await lost(() => as(() => pages.startPage("org", { title: "Offer" })));
  assert.deepEqual(started, { error: msg("save.unknown") });
  const [deck] = await db.select().from(decks);
  const { value: saved } = await lost(() => as(() => pages.updatePageInfo(deck.id, { title: { was: "Offer", now: "Autumn" } })));
  assert.deepEqual(saved, { ok: false, error: msg("save.unknown") });
  assert.equal((await db.select().from(decks))[0].title, "Autumn");
  assert.deepEqual((await lost(() => as(() => pages.importPage("org", { html: HTML })))).value, { error: msg("save.unknown") });
  assert.deepEqual((await lost(() => as(() => tokens.createApiToken("org", "Claude")))).value, { ok: false, error: msg("token.unknown") });
  assert.equal((await db.select().from(apiTokens)).length, 1);
});

/** Slides with a number and two versions, and a free page with two. */
async function projects() {
  await inCompany();
  for (const kind of ["slides", "page"] as const) {
    await db.insert(decks).values({ id: kind, orgId: "org", ownerId: "lin", kind, title: "Offer", lang: "en", markdown: kind === "slides" ? "# New\n" : "" });
    const kept = await db.insert(deckVersions).values([1, 2].map((version) => ({ deckId: kind, version, markdown: version === 1 ? "# Old\n" : "# New\n", html: HTML, slides: 1, slideTitles: ["Offer"], createdBy: "lin" }))).returning();
    await db.update(decks).set({ currentVersionId: kept[1].id }).where(eq(decks.id, kind));
  }
  const [old] = await db.select().from(deckVersions).where(and(eq(deckVersions.deckId, "page"), eq(deckVersions.version, 1)));
  return { old };
}
const versionsOf = async (id: string) => (await db.select().from(deckVersions).where(eq(deckVersions.deckId, id))).length;

test("going back to a version and deleting a project: nobody knows, or certainly not done, each in its own words", async () => {
  const { old } = await projects();
  const steps = [
    [() => slides.restoreSlidesVersion("slides", 1, markOf("# New\n")), "version.restore", /insert into "deck_versions"/],
    [() => pages.restorePageVersion("page", old.id), "version.restore", /insert into "deck_versions"/],
    [() => slides.deleteReport("slides"), "project.delete", /delete from "decks"/],
    [() => pages.deletePage("page"), "project.delete", /delete from "decks"/],
  ] as const;
  for (const [step, not, on] of steps) {
    const before = [await versionsOf("slides"), await versionsOf("page")];
    assert.deepEqual((await refused(on, () => as(step as () => Promise<unknown>))).value, { ok: false, error: msg(not) });
    assert.deepEqual([await versionsOf("slides"), await versionsOf("page")], before, "nothing was done");
    assert.deepEqual((await lost(() => as(step as () => Promise<unknown>))).value, { ok: false, error: msg("step.unknown") });
    assert.notDeepEqual([await versionsOf("slides"), await versionsOf("page")], before, "it was done");
  }
  assert.equal((await db.select().from(decks)).length, 0);
});

test("what is certainly not saved is still said not to be: a project, an access key, a number, a text given up", async () => {
  await projects();
  await db.insert(deckValues).values({ deckId: "slides", key: "days", data: { key: "days", label: "Days", value: 30, unit: "" } as never });
  const says = async (on: RegExp, run: () => Promise<unknown>) => (await refused(on, () => as(run))).value;
  for (const make of [() => pages.startPage("org", { title: "Two" }), () => slides.startReport("org", { title: "Two" })]) assert.deepEqual(await says(/insert into "decks"/, make), { error: msg("project.create") });
  assert.deepEqual(await says(/insert into "api_tokens"/, () => tokens.createApiToken("org", "Claude")), { ok: false, error: msg("project.create") });
  assert.deepEqual(await says(/update "deck_values"/, () => slides.updateValue("slides", "days", 45, 30)), { ok: false, error: msg("save.failed") });
  assert.deepEqual(await says(/insert into "deck_versions"/, () => slides.keepReportText("slides", "# Mine\n")), { ok: false, error: msg("project.info") });
  assert.deepEqual([(await db.select().from(decks)).length, (await db.select().from(apiTokens)).length, await versionsOf("slides")], [2, 0, 2]);
});

test("a translation whose storing nobody is sure of is not said to have failed", async () => {
  await projects();
  const { to } = await refused(/insert into "deck_translations"/, () => as(() => slides.translateSlides(form({ id: "slides", lang: "de" }))));
  assert.equal(to?.searchParams.get("error"), "step.unknown");
  assert.equal((await db.select().from(deckTranslations)).length, 1);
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

test("importing a URL whose storing nobody is sure of says nobody knows; a real fetch failure keeps its own words; a DB refusal says not saved", async () => {
  await inCompany();
  mock.method(BlockList.prototype, "check", () => false);
  let mode: "ok" | "fail" | "nul" = "ok";
  const site = createServer((_, res) => {
    if (mode === "fail") { res.statusCode = 500; res.end("boom"); return; }
    res.setHeader("content-type", "text/html");
    res.end(mode === "nul" ? "<title>K-200</title><p>bad&#0;text</p>" : "<title>K-200</title><p>K-200 machine</p>");
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  try {
    const { to } = await refused(/insert into "knowledge_files"/, () => as(() => knowledge.importUrl("org", form({ url }))));
    assert.equal(to?.pathname, "/knowledge");
    assert.equal(to?.searchParams.get("error"), "step.unknown");
    assert.equal((await db.select().from(knowledgeFiles)).length, 1);
    mode = "fail";
    const failed = await as(() => knowledge.importUrl("org", form({ url })));
    assert.equal(failed.to?.pathname, "/knowledge");
    const err = errorInUrl(failed.to?.searchParams.get("error") ?? undefined);
    assert.equal(err?.code, "url.failed");
    assert.match(sentence("zh", err!), /^抓取失败/);
    assert.match(sentence("en", err!), /^Fetch failed/);
    assert.equal((await db.select().from(knowledgeFiles)).length, 1);
    mode = "nul";
    const denied = await as(() => knowledge.importUrl("org", form({ url })));
    assert.equal(denied.to?.pathname, "/knowledge");
    assert.deepEqual(errorInUrl(denied.to?.searchParams.get("error") ?? undefined), msg("save.failed"));
    assert.equal((await db.select().from(knowledgeFiles)).length, 1);
  } finally {
    site.close();
    site.closeAllConnections();
  }
});

test("disconnecting an app: DB refusal says not disconnected, lost answer says nobody knows", async () => {
  await inCompany();
  assert.deepEqual((await as(() => tokens.disconnectApp("bad\0id"))).value, { ok: false, error: msg("app.disconnect") });
  assert.deepEqual((await refused(/delete from "connections"/, () => as(() => tokens.disconnectApp("conn-1")))).value, { ok: false, error: msg("step.unknown") });
});

test("a connector file upload whose storing nobody is sure of is not said to have failed to keep the file", async () => {
  await inCompany();
  const { token, hash, prefix } = newToken();
  await db.insert(apiTokens).values({ orgId: "org", userId: "lin", name: "t", hash, prefix });
  const body = new FormData();
  body.set("file", new File(["K-200 specifications"], "spec.txt", { type: "text/plain" }));
  const req = new NextRequest("http://localhost:3000/api/mcp/files", { method: "POST", headers: { authorization: `Bearer ${token}` }, body });
  const res = await refused(/insert into "knowledge_files"/, () => mcpFiles.POST(req));
  const json = await res.json() as { error?: string };
  assert.equal(res.status, 500);
  assert.doesNotMatch(json.error ?? "", /could not keep/i);
  assert.match(json.error ?? "", /can't tell|check/i);
  assert.equal((await db.select().from(knowledgeFiles)).length, 1);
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

test("a redirect of Next's while the language is looked up goes on its way", async () => {
  const signal = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" });
  mock.method(db, "select", () => { throw signal; });
  assert.equal(address((await as(server.getLang, { cookies: {} })).to), "/login");
  assert.equal(logs.length, 0);
});

test("unbinding a provider nobody is sure of signs out and tells the person to check", async () => {
  await inCompany();
  await db.insert(accounts).values({ userId: "lin", type: "oidc", provider: "google", providerAccountId: "g-1" });
  const { to } = await lost(() => as(() => account.unbindProvider(form({ by: "google", current: OLD }))));
  assert.equal(to?.pathname, "/login");
  assert.equal(to?.searchParams.get("oauth"), "unbind-unknown");
  assert.equal(to?.searchParams.get("by"), "google");
  assert.equal((await db.select().from(accounts)).length, 0);
});

test("binding a provider whose commit nobody is sure of says unknown, not failed", async () => {
  await inCompany();
  const to = await lost(() => oauthProviders.round.run(
    { by: "google", next: ACCOUNT, purpose: { user: "lin", version: 0 }, down: false },
    () => oauthCallback.arrive("google", { sub: "g-2", email: EMAIL, email_verified: true }),
  ));
  assert.equal(typeof to, "string");
  const u = new URL(to as string, "http://localhost:3000");
  assert.equal(u.pathname, ACCOUNT);
  assert.equal(u.searchParams.get("link"), "unknown");
  assert.equal(u.searchParams.get("by"), "google");
  assert.equal((await db.select().from(accounts)).length, 1);
});

test("saving a monthly alert whose answer is lost redirects to alert=unknown", async () => {
  await inCompany();
  const prev = process.env.BILLING_ENABLED;
  process.env.BILLING_ENABLED = "1";
  try {
    const { to } = await refused(/update "users"/, () => as(() => balance.setMonthlyAlert(form({ dollars: "25" }))));
    assert.equal(to?.pathname, "/settings/balance");
    assert.equal(to?.searchParams.get("alert"), "unknown");
  } finally {
    if (prev === undefined) delete process.env.BILLING_ENABLED; else process.env.BILLING_ENABLED = prev;
  }
});

test("the new sentences exist in English", () => {
  for (const words of [
    TRY, NOT_YOU,
    "和数据库的连接断了，用 {who} 登录没有收到结果。请再试一次，也可以用邮箱登录。",
    "和数据库的连接断了，不能确定有没有解绑 {who}。请重新登录，再到「个人账号」看看它还在不在。",
    "没有收到保存结果，不能确定有没有绑定 {who}。请刷新页面看一看，如果还没有绑定，再试一次。",
    "没有收到保存结果，不能确定提醒金额有没有保存。请刷新页面看一看。",
  ]) assert.ok(DICT[words], `missing English translation for: ${words}`);
  assert.match(sentence("en", msg("save.unknown")), /refresh the page/);
});
