// Adding Google or Microsoft to an account and taking it off, on the account page, and what a new password does to them. The site, Auth.js
// and a real database run; only the two providers are played (./test-provider).
import "../test-session";
import { migrated } from "../db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { decode, encode } from "next-auth/jwt";
import { connect, exchange, membershipForConnection } from "../connect/connections";
import { resource } from "../connect/request";
import { db } from "../db";
import { accounts, members, orgs, rateLimits, users, verificationTokens } from "../db/schema";
import { hashUserPassword } from "../password";
import { membershipsOf } from "../spaces";
import { TRIP_COOKIE } from "./callback";
import { agrees, cancels, instead, type Name, type Person } from "./test-provider";
import { Browser, online, read, SITE, VARIABLES } from "./test-browser";

process.env.RESEND_API_KEY = "fake";
Object.assign(process.env, VARIABLES);
const EMAIL = "lin@example.com", OLD = "old-password", NEW = "new-password", PAGE = "/settings/account", added = (by: Name) => `${PAGE}?saved=linked&by=${by}`, ADDED = added("google");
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
  assert.ok(code);
  const fields: Record<string, string> = { grant_type: "authorization_code", code, client_id: "https://claude.ai/x", redirect_uri: "https://claude.ai/back", code_verifier: verifier, resource: resource() };
  const got = await exchange((name) => fields[name], new Headers());
  assert.ok("access_token" in got);
  return async () => !!(await membershipForConnection(`Bearer ${got.access_token}`));
}

for (const by of BOTH) test(`${by}: added with the password, it opens this account, whatever address it has there`, async () => {
  const browser = await signedIn();
  assert.equal(await binds(browser, by), added(by));
  assert.equal(await browser.whoIs(), "lin");
  assert.equal(await letsIn(by), "lin");
  assert.deepEqual((await db.select().from(users).where(eq(users.id, "lin")))[0].email, EMAIL);
  const { html } = await browser.page("account", { saved: "linked", by });
  assert.ok(html.includes(`已绑定 ${by === "google" ? "Google" : "Microsoft"}。以后可以直接用它登录。`) && html.includes("未绑定"), "one is, the other is not");
  assert.equal(await binds(browser, by), added(by), "once more changes nothing");
  assert.equal((await links()).length, 1);
});

test("a wrong password, none, or too many wrong ones do not even lead to the provider", async () => {
  const browser = await signedIn();
  assert.equal((await browser.bind("google", "not-it")).search, "?link=wrong&by=google");
  assert.equal((await browser.bind("google", "")).search, "?link=wrong&by=google");
  assert.ok(!browser.jar.has(TRIP_COOKIE));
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
});

/** The site's own note of what a trip is for, whatever it is called. */
const noteOf = (b: Browser) => [...b.jar.keys()].find((k) => k.startsWith("webdeck_"))!;
const LOST: [name: string, lose: (b: Browser, by: Name) => Promise<unknown>][] = [
  ["gone", async (b) => { b.jar.delete(noteOf(b)); }],
  ["run out", async (b) => {
    const salt = noteOf(b), secret = process.env.AUTH_SECRET!, { exp: _, ...token } = (await decode({ token: b.jar.get(salt)!, secret, salt }))!;
    b.jar.set(salt, await encode({ token, secret, salt, maxAge: -60 }));
  }],
  ["made up", async (b) => { b.jar.set(noteOf(b), b.jar.get(noteOf(b))!.slice(0, -4) + "AAAA"); }],
  ["that of another trip", async (b, by) => {
    const other = new Browser();
    await other.withPassword("wei@example.com", OLD); await other.bind(by, OLD);
    b.jar.set(noteOf(b), other.jar.get(noteOf(other))!);
  }],
];
for (const by of BOTH) for (const [name, lose] of LOST) test(`${by}: coming back to add it while the note of the trip is ${name} adds nothing, makes no account and signs nobody else in`, async () => {
  const browser = await signedIn(), back = agrees(await browser.bind(by, OLD), HERS[by]);
  await lose(browser, by);
  const { to } = await quiet(() => browser.visit(back));
  assert.deepEqual([await browser.whoIs(), (await db.select().from(users)).length, await links()], ["lin", 2, []]);
  assert.equal(to, `${PAGE}?link=failed&by=${by}`);
  assert.match((await browser.page("account", { link: "failed", by })).html, /role="alert"[^>]*>没有绑定 (Google|Microsoft)。请再试一次。</);
  assert.equal(await binds(browser, by), added(by), "and once more works");
});

test("a provider that already leads into another account does not sign them in there when the note is lost", async () => {
  await binds(await signedIn("wei@example.com"), "google");
  const browser = await signedIn(), back = agrees(await browser.bind("google", OLD), HERS.google);
  browser.jar.delete(noteOf(browser));
  assert.equal((await quiet(() => browser.visit(back))).to, `${PAGE}?link=failed&by=google`);
  assert.equal(await browser.whoIs(), "lin");
});

test("the note of a trip outlives everything Auth.js keeps of it, so that a trip that still counts is always known for what it is", async () => {
  const browser = await signedIn(), page = await browser.bind("google", OLD), secret = process.env.AUTH_SECRET!;
  const until = async (token: string, salt: string) => (await decode({ token, secret, salt }))!.exp!;
  const theirs = await Promise.all([until(page.searchParams.get("state")!, "encodedState"), ...["state", "pkce.code_verifier", "nonce"].map((n) => until(browser.jar.get(`authjs.${n}`)!, `authjs.${n}`))]);
  const ours = await until(browser.jar.get(TRIP_COOKIE)!, TRIP_COOKIE);
  assert.ok(ours - Math.max(...theirs) >= 5 * 60, `${ours - Math.max(...theirs)} seconds longer`);
  assert.ok(browser.until.get(TRIP_COOKIE)! - browser.until.get("authjs.state")! >= 5 * 60 * 1000, "and so does its cookie");
});

for (const [minutes, to] of [[12, ADDED], [14.9, ADDED], [16, `${PAGE}?link=failed&by=google`], [40, `${PAGE}?link=failed&by=google`]] as const) test(`back after ${minutes} minutes: ${to === ADDED ? "added" : "not added"}, and still signed in as before`, async () => {
  const browser = await signedIn(), Now = Date, ago = minutes * 60_000;
  // the trip began that long ago: only its beginning runs at another time
  globalThis.Date = class extends Now { constructor(...at: [string]) { super(...(at.length ? at : [Now.now() - ago]) as [string]); } static now() { return Now.now() - ago; } } as DateConstructor;
  const page = await browser.bind("google", OLD).finally(() => { globalThis.Date = Now; });
  assert.equal((await quiet(() => browser.visit(agrees(page, HERS.google)))).to, to);
  assert.deepEqual([await browser.whoIs(), (await db.select().from(users)).length, await links()], ["lin", 2, to === ADDED ? ["lin google"] : []]);
});

test("signing in on the way to the account page is signing in, also when it goes to the very address where adding ends", async () => {
  for (const by of BOTH) for (const next of [PAGE, added(by)]) {
    const browser = new Browser();
    assert.equal(await browser.signIn(by, HERS[by], { next }), next);
    const who = await browser.whoIs();
    assert.ok(who && who !== "lin" && who !== "wei");
  }
  assert.equal((await db.select().from(users)).length, 4);
});

test("signing in while the note of the trip is gone lets nobody in, and keeps the way on", async () => {
  const browser = new Browser(), page = await browser.press("google", "/pages/7");
  browser.jar.delete(TRIP_COOKIE);
  assert.equal((await quiet(() => browser.visit(agrees(page, HERS.google)))).to, "/login?oauth=failed&by=google&next=%2Fpages%2F7");
  assert.equal((await db.select().from(users)).length, 2);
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
  assert.equal(await here.unbind("google", OLD), `${PAGE}?saved=unlinked&by=google`);
  assert.ok((await here.page("account", { saved: "unlinked", by: "google" })).html.includes("已解绑 Google"));
  for (const [saved, by] of [["linked", "google"], ["unlinked", "microsoft"], ["linked", "evil"]]) assert.doesNotMatch((await here.page("account", { saved, by })).html, /已绑定 (Google|Microsoft)。|已解绑/, "only what is so");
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
  assert.ok(page.html.includes("Microsoft 登录会解绑") && page.html.includes("这不代表账号被盗"));
  assert.equal(await app(), true, "opening it changes nothing");
  await owner.saveFirst(page.html, NEW);
  assert.deepEqual([await owner.whoIs(), await stranger.whoIs(), await app(), await links()], ["lin", null, false, []]);
});

test("the first mail link can be left alone: back to the button they used, and everything is as it was, the link too", async () => {
  const microsoft = HERS.microsoft, phone = new Browser(), at = new Browser(), next = "/pages/7";
  await db.delete(users);
  await phone.signIn("microsoft", { ...microsoft, email: EMAIL });
  const all = async () => [await db.select().from(users), await db.select().from(accounts), await db.select().from(verificationTokens)];
  await at.mailLink(EMAIL, next);
  const link = new URL(/http\S+/.exec(mails.at(-1)!.text)![0]), before = await all(), { html } = await at.visit(link);
  const back = /<a href="([^"]+)">什么都不改，回登录页用以前的按钮登录</.exec(html)![1];
  assert.equal(back, "/login?next=%2Fpages%2F7");
  assert.equal(await at.whoIs(), null);
  assert.equal(await at.signIn("microsoft", { ...microsoft, email: EMAIL }, { next: read(back).get("next")! }), next);
  assert.deepEqual(await all(), before);
  assert.equal(await phone.whoIs(), await at.whoIs());
  assert.ok((await new Browser().visit(link)).html.includes("什么都不改"), "and the link still opens the page");
  at.jar.set("lang", "en");
  assert.match((await at.visit(link)).html, /does not mean that your account was stolen[^]*Change nothing, and sign in with the button you used before/);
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
