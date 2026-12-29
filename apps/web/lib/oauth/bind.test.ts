// Adding Google or Microsoft to an account and taking it off, on the account page, and what a new password does to them. The site, Auth.js
// and a real database run; only the two providers are played (./test-provider).
import "../test-session";
import { migrated } from "../db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { connect, exchange, membershipForConnection } from "../connect/connections";
import { resource } from "../connect/request";
import { db } from "../db";
import { accounts, members, orgs, rateLimits, users, verificationTokens } from "../db/schema";
import { hashUserPassword } from "../password";
import { membershipsOf } from "../spaces";
import { agrees, cancels, instead, type Name, type Person } from "./test-provider";
import { Browser, online, read, SITE, VARIABLES } from "./test-browser";

process.env.RESEND_API_KEY = "fake";
Object.assign(process.env, VARIABLES);
const EMAIL = "lin@example.com", OLD = "old-password", NEW = "new-password", PAGE = "/settings/account", ADDED = `${PAGE}?saved=provider`;
const HERS: Record<Name, Person> = { google: { sub: "1001", email: "lin.private@example.com", name: "Lin" }, microsoft: { sub: "aaaaaaaa-0000-4000-8000-000000000001", email: "l.wei@example.com", name: "Lin" } };
const BOTH: Name[] = ["google", "microsoft"];
const mails: { to: string; text: string }[] = [];
let hash: string;
before(async () => {
  await migrated();
  hash = await hashUserPassword(OLD);
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
});
beforeEach(async () => {
  mock.restoreAll(); online(mails); instead.clear(); mails.length = 0;
  await db.delete(users); await db.delete(rateLimits); await db.delete(verificationTokens);
  await person("lin", EMAIL); await person("wei", "wei@example.com");
});
async function person(id: string, email: string, more: Partial<typeof users.$inferInsert> = {}) {
  await db.insert(users).values({ id, email, name: id, passwordHash: hash, emailVerified: new Date(), ...more });
  await db.insert(members).values({ id: `m-${id}`, orgId: "org", userId: id, role: "admin" });
}
const change = (more: Partial<typeof users.$inferInsert>) => db.update(users).set(more).where(eq(users.id, "lin"));
const links = async () => (await db.select().from(accounts)).map((a) => `${a.userId} ${a.provider}`).sort();
async function quiet<T>(run: () => Promise<T>): Promise<T> {
  const spy = mock.method(console, "error", () => {});
  try { return await run(); } finally { spy.mock.restore(); }
}
async function signedIn(email = EMAIL, password = OLD) {
  const browser = new Browser();
  assert.equal(await browser.withPassword(email, password), "/home");
  return browser;
}
/** Adds a provider all the way. Where they end up. */
async function binds(browser: Browser, by: Name, who = HERS[by], password = OLD) {
  const page = await browser.bind(by, password);
  return page.origin === SITE ? page.pathname + page.search : (await browser.visit(agrees(page, who))).to;
}
const letsIn = async (by: Name, who = HERS[by]) => { const b = new Browser(), to = await b.signIn(by, who); return (await b.whoIs()) ?? read(to).get("oauth"); };
/** An AI app this person let in by signing in: whether it still gets through. */
async function aiApp() {
  const [u] = await db.select().from(users).where(eq(users.id, "lin")), [m] = await membershipsOf({ id: u.id, email: u.email!, name: u.name });
  const verifier = "v".repeat(43), client = { id: "https://claude.ai/x", app: "Claude", redirectUri: "https://claude.ai/back", local: false } as never;
  const code = await connect(m, u.sessionVersion, client, { code_challenge: createHash("sha256").update(verifier).digest("base64url") });
  const fields: Record<string, string> = { grant_type: "authorization_code", code, client_id: "https://claude.ai/x", redirect_uri: "https://claude.ai/back", code_verifier: verifier, resource: resource() };
  const got = await exchange((name) => fields[name], new Headers());
  assert.ok("access_token" in got);
  return async () => !!(await membershipForConnection(`Bearer ${got.access_token}`));
}

for (const by of BOTH) test(`${by}: added with the password, it opens this account, whatever address it has there`, async () => {
  const browser = await signedIn();
  assert.equal(await binds(browser, by), ADDED);
  assert.equal(await browser.whoIs(), "lin");
  assert.equal(await letsIn(by), "lin");
  assert.deepEqual((await db.select().from(users).where(eq(users.id, "lin")))[0].email, EMAIL);
  const { html } = await browser.page("account", { saved: "provider" });
  assert.ok(html.includes("已绑定") && html.includes("未绑定"), "one is, the other is not");
  assert.equal(await binds(browser, by), ADDED, "once more changes nothing");
  assert.equal((await links()).length, 1);
});

test("a wrong password, none, or too many wrong ones do not even lead to the provider", async () => {
  const browser = await signedIn();
  assert.equal((await browser.bind("google", "not-it")).search, "?link=wrong&by=google");
  assert.equal((await browser.bind("google", "")).search, "?link=wrong&by=google");
  assert.ok(!browser.jar.has("webdeck_link"));
  for (let i = 0; i < 10; i++) await browser.bind("google", "not-it");
  assert.equal((await browser.bind("google", OLD)).search, "?link=wait&by=google");
  await db.delete(rateLimits);
  await change({ passwordHash: null });
  assert.equal((await browser.bind("google", "")).search, "?link=none&by=google");
  const { html } = await browser.page("account", { link: "none", by: "google" });
  assert.ok(html.includes("绑定前请先设置密码"));
  assert.deepEqual(await links(), []);
});

test("signing in with a provider while signed in adds nothing to the account in the cookie", async () => {
  const browser = await signedIn(), page = await browser.press("google");
  assert.equal((await browser.visit(agrees(page, HERS.google))).to, "/home");
  assert.notEqual(await browser.whoIs(), "lin");
  assert.ok(!(await links()).includes("lin google"));
});

test("the leave to add a provider counts for one trip, one provider, this person and this sign-in", async () => {
  // the leave of a trip that was given up, and another trip that is only signing in
  const browser = await signedIn();
  await browser.bind("google", OLD);
  await browser.visit(agrees(await browser.press("google"), HERS.google));
  assert.ok(!(await links()).includes("lin google"));

  const ended: [name: string, meanwhile: (b: Browser) => Promise<unknown>][] = [
    ["the password was changed elsewhere", async () => { await (await signedIn()).setPassword({ current: OLD, password: NEW, confirm: NEW }); }],
    ["signed out", async (b) => { b.jar.delete("authjs.session-token"); }],
    ["somebody else signed in", async (b) => { await b.withPassword("wei@example.com", OLD); }],
  ];
  for (const [name, meanwhile] of ended) {
    await db.delete(accounts); await change({ passwordHash: hash, sessionVersion: 0 });
    const b = await signedIn(), back = agrees(await b.bind("google", OLD), HERS.google);
    await meanwhile(b);
    const to = (await quiet(() => b.visit(back))).to;
    assert.equal(to, `/login?oauth=ended&by=google&next=%2Fsettings%2Faccount`, name);
    assert.deepEqual(await links(), [], name);
  }

  // a leave somebody made up, or that is over
  await db.delete(accounts); await change({ passwordHash: hash, sessionVersion: 0 });
  const forged = await signedIn("wei@example.com"), page = await forged.bind("google", OLD), own = forged.jar.get("webdeck_link")!;
  forged.jar.set("webdeck_link", own.slice(0, -4) + "AAAA");
  await forged.visit(agrees(page, HERS.google));
  assert.ok(!(await links()).some((l) => /^(lin|wei) /.test(l)));
});

test("a leave is over after ten minutes", async () => {
  const browser = await signedIn(), page = await browser.bind("google", OLD), back = agrees(page, HERS.google);
  const { decode } = await import("next-auth/jwt");
  const leave = await decode({ token: browser.jar.get("webdeck_link")!, secret: process.env.AUTH_SECRET!, salt: "webdeck_link" });
  assert.equal(leave!.exp! - leave!.iat!, 600);
  assert.equal((await browser.visit(back)).to, ADDED);
});

test("one that belongs to another account, or a second one of the same provider, is not added", async () => {
  const wei = await signedIn("wei@example.com"), lin = await signedIn();
  assert.equal(await binds(wei, "google"), ADDED);
  assert.equal(await binds(lin, "google"), `${PAGE}?link=taken&by=google`);
  assert.equal(await lin.whoIs(), "lin", "and nobody is signed in as somebody else");
  assert.equal(await binds(wei, "google", { ...HERS.google, sub: "1002" }), `${PAGE}?link=already&by=google`);
  assert.deepEqual(await links(), ["wei google"]);
  for (const link of ["taken", "already", "down", "failed", "cancelled"]) for (const lang of ["zh", "en"]) {
    lin.jar.set("lang", lang);
    assert.match((await lin.page("account", { link, by: "google" })).html, /role="alert"[^>]*>[^<{]*Google[^<{]*</);
  }
});

test("cancelled, gone wrong or down: back on the account page, and nothing added", async () => {
  const browser = await signedIn();
  assert.equal((await quiet(async () => browser.visit(cancels(await browser.bind("google", OLD))))).to, `${PAGE}?link=cancelled&by=google`);
  assert.equal((await quiet(async () => browser.visit(agrees(await browser.bind("google", OLD), HERS.google, { key: "forged" })))).to, `${PAGE}?link=failed&by=google`);
  const page = await browser.bind("google", OLD);
  instead.set(/token$/, async () => Response.json({}, { status: 500 }));
  assert.equal((await quiet(() => browser.visit(agrees(page, HERS.google)))).to, `${PAGE}?link=down&by=google`);
  instead.set(/well-known/, async () => Response.json({}, { status: 500 }));
  assert.equal((await quiet(() => browser.bind("google", OLD))).search, "?link=down&by=google");
  assert.equal(await browser.whoIs(), "lin");
  assert.deepEqual(await links(), []);
});

test("taking one off: with the password, and then it leads in no more, other devices sign in again and AI apps connect again", async () => {
  const here = await signedIn(), other = await signedIn();
  for (const by of BOTH) await binds(here, by);
  const app = await aiApp();
  assert.equal(await app(), true);
  assert.equal(await here.unbind("google", "not-it"), `${PAGE}?link=wrong&by=google`);
  assert.equal((await links()).length, 2);
  const { html } = await here.page("account", { link: "wrong", by: "google" });
  assert.ok(html.includes("解绑后不能再用 Google 登录") && html.includes("其他设备都要重新登录") && html.includes("登录连接的 AI 应用也要重新连接") && html.includes("当前密码不正确"));
  assert.equal(await here.unbind("google", OLD), ADDED);
  assert.deepEqual(await links(), ["lin microsoft-entra-id"]);
  assert.deepEqual([await here.whoIs(), await other.whoIs(), await app()], ["lin", null, false]);
  assert.notEqual(await letsIn("google"), "lin");
  assert.equal(await letsIn("microsoft"), "lin");
});

test("without a password none is taken off: it may be the only way in", async () => {
  const browser = await signedIn();
  await binds(browser, "google");
  await change({ passwordHash: null });
  assert.equal(await browser.unbind("google", ""), `${PAGE}?link=none&by=google`);
  assert.ok((await browser.page("account", { link: "none", by: "google" })).html.includes("解绑前请先设置密码"));
  assert.deepEqual(await links(), ["lin google"]);
});

test("a new password ends what was signed in with a provider, and takes the provider off when the box is ticked", async () => {
  const here = await signedIn();
  await binds(here, "google");
  const phone = new Browser();
  await phone.signIn("google", HERS.google);
  const app = await aiApp(), { html } = await here.page("account");
  assert.ok(!html.includes("因为这个邮箱还没有确认过"));
  assert.equal(await here.setPassword({ current: OLD, password: NEW, confirm: NEW }), `${PAGE}?saved=password`);
  assert.deepEqual([await here.whoIs(), await phone.whoIs(), await app()], ["lin", null, false]);
  assert.equal(await letsIn("google"), "lin", "it stays unless they say so");
  await here.setPassword({ current: NEW, password: OLD, confirm: OLD, unbind: "on" });
  assert.deepEqual(await links(), []);
});

/** The token in the reset mail that was sent last. */
const tokenIn = (text: string) => new URL(/http\S+/.exec(text)![0]).searchParams.get("token")!;
async function reset(browser: Browser) {
  const { sendReset } = await import("../../app/(auth)/login/actions"), { form } = await import("../test-session");
  await browser.run(() => sendReset(null, form({ email: EMAIL, next: "" })));
  return tokenIn(mails.at(-1)!.text);
}

test("a password reset by mail: the page names the provider, and it goes when ticked, or without asking while nobody has confirmed the address", async () => {
  await binds(await signedIn(), "google");
  const browser = new Browser();
  let token = await reset(browser), { html } = await browser.page("login", { mode: "reset", token });
  assert.ok(html.includes("改密码后，用它仍然可以登录") && html.includes('name="unbind"'));
  await browser.resetPassword({ token, password: NEW, confirm: NEW });
  assert.deepEqual(await links(), ["lin google"]);
  token = await reset(browser);
  await browser.resetPassword({ token, password: NEW, confirm: NEW, unbind: "on" });
  assert.deepEqual(await links(), []);

  await binds(await signedIn(EMAIL, NEW), "google", HERS.google, NEW);
  await change({ emailVerified: null, passwordHash: null });
  const app = await aiApp(), old = new Browser();
  await old.signIn("google", HERS.google);
  token = await reset(browser);
  ({ html } = await browser.page("login", { mode: "reset", token }));
  assert.ok(html.includes("保存后，Google 登录会解绑，因为这个邮箱还没有确认过") && !html.includes('name="unbind"'));
  await browser.resetPassword({ token, password: OLD, confirm: OLD });
  assert.deepEqual([await links(), await old.whoIs(), await browser.whoIs(), await app()], [[], null, "lin", false]);
});

test("the first mail link to an address nobody confirmed ends the earlier password, the provider and the AI apps", async () => {
  await change({ emailVerified: null });
  const stranger = await signedIn();
  await binds(stranger, "microsoft");
  const app = await aiApp(), owner = new Browser();
  await owner.mailLink(EMAIL);
  const page = await owner.visit(new URL(/http\S+/.exec(mails.at(-1)!.text)![0]));
  assert.ok(page.html.includes("Microsoft 登录会解绑"));
  assert.equal(await app(), true, "opening it changes nothing");
  await owner.saveFirst(page.html, NEW);
  assert.deepEqual([await owner.whoIs(), await stranger.whoIs(), await app(), await links()], ["lin", null, false, []]);
});

test("the account page offers both, in both languages, and only at the site's own address", async () => {
  const browser = await signedIn();
  for (const [lang, words] of [["zh", ["未绑定", "绑定 Google", "绑定 Microsoft"]], ["en", ["Not linked", "Link Google", "Link Microsoft"]]] as const) {
    browser.jar.set("lang", lang);
    const { html } = await browser.page("account", { link: "wrong", by: "google" }), other = await browser.page("account", { link: "wrong", by: "microsoft" });
    for (const word of words) assert.ok(html.includes(word) || other.html.includes(word), word);
  }
  const elsewhere = new Browser("allpage-preview.example");
  elsewhere.jar = new Map(browser.jar);
  assert.doesNotMatch((await elsewhere.page("account")).html, /Google|Microsoft/);
});
