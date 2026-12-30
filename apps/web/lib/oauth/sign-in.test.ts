// Signing in with Google or Microsoft: what counts as their answer, whose account it opens, and where the person goes. The site, Auth.js
// and a real database run; only the two providers are played (./test-provider).
import "../test-session";
import { migrated } from "../db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "../db";
import { accounts, invites, members, orgs, rateLimits, users, verificationTokens } from "../db/schema";
import { translate } from "../i18n/core";
import { hashUserPassword } from "../password";
import { agrees, asked, cancels, COMPANY, instead, issuerOf, PERSONAL, type Name, type Person, type Wrong } from "./test-provider";
import { Browser, online, read, SITE, VARIABLES } from "./test-browser";

process.env.RESEND_API_KEY = "fake";
Object.assign(process.env, VARIABLES);
const OID = "aaaaaaaa-0000-4000-8000-000000000001", OTHER = "aaaaaaaa-0000-4000-8000-000000000002";
const PEOPLE: Record<Name, Person> = { google: { sub: "1001", email: "Lin@example.com", name: "Lin", hd: "example.com" }, microsoft: { sub: OID, email: "Lin@example.com", name: "Lin" } };
/** Nobody's: Gmail gives out no name this short. Put together here, because no file may have a mail address outside example.com. */
const at = (domain: string) => `x@${domain}`, GMAIL = at("gmail.com");
const BOTH: Name[] = ["google", "microsoft"];

let hash: string;
const mails: { to: string; text: string }[] = [];
before(async () => {
  await migrated();
  hash = await hashUserPassword("old-password");
  await db.insert(orgs).values([{ id: "org", name: "Kaiyue", slug: "kaiyue" }]);
});
beforeEach(async () => {
  mock.restoreAll(); online(mails); instead.clear(); mails.length = asked.length = 0;
  await db.delete(users); await db.delete(rateLimits); await db.delete(verificationTokens); await db.delete(invites);
});
const all = () => db.select().from(users), links = () => db.select().from(accounts);
const person = (more: Partial<typeof users.$inferInsert> = {}) => db.insert(users).values({ id: "lin", email: "lin@example.com", passwordHash: hash, emailVerified: new Date(), ...more });
async function logged<T>(run: () => Promise<T>): Promise<{ result: T; log: string }> {
  const lines: string[] = [], spies = (["error", "warn", "log", "info", "debug"] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { lines.push(format(...a)); }));
  try { return { result: await run(), log: lines.join("\n") }; } finally { spies.forEach((s) => s.mock.restore()); }
}
const quiet = async <T>(run: () => Promise<T>) => (await logged(run)).result;
/** Nobody got in, and nothing was made. */
async function nothing(browser: Browser) {
  assert.equal(await browser.whoIs(), null);
  assert.deepEqual([await all(), await links()], [[], []]);
}

for (const by of BOTH) test(`${by}: the first time makes an account, and the next time opens it`, async () => {
  const first = new Browser(), page = await first.press(by, "/pages/7?tab=2"), q = page.searchParams;
  assert.deepEqual([q.get("scope"), q.get("code_challenge_method"), q.get("response_type")], ["openid email profile", "S256", "code"]);
  assert.ok(q.get("state") && q.get("nonce") && q.get("code_challenge"));
  assert.equal(q.get("redirect_uri"), `${SITE}/api/auth/callback/${by === "google" ? "google" : "microsoft-entra-id"}`);
  assert.equal((await first.visit(agrees(page, PEOPLE[by]))).to, "/pages/7?tab=2");
  const [u] = await all(), [a] = await links();
  assert.equal(await first.whoIs(), u.id);
  assert.deepEqual([u.email, u.name, u.image, u.passwordHash], [PEOPLE[by].email!.toLowerCase(), "Lin", null, null]);
  assert.equal(!!u.emailVerified, by === "google", "only Google's word counts for the mailbox");
  assert.equal(a.providerAccountId, by === "google" ? "1001" : `${COMPANY}.${OID}`);
  for (const kept of [a.access_token, a.refresh_token, a.id_token, a.expires_at, a.scope]) assert.equal(kept, null, "nothing of theirs is kept");
  const again = new Browser();
  assert.equal(await again.signIn(by, { ...PEOPLE[by], email: "moved@example.com", name: "New" }), "/home");
  assert.equal(await again.whoIs(), u.id, "another address there is still the same person");
  assert.deepEqual(await all(), [u]);
  assert.ok(!asked.some((url) => /userinfo|graph\.microsoft/.test(url)));
});

const past = Math.floor(Date.now() / 1000) - 3600;
const WRONG: [name: string, wrong: Wrong, only?: Name][] = [
  ["another nonce", { claims: { nonce: "another" } }],
  ["no nonce", { claims: { nonce: undefined } }],
  ["another audience", { claims: { aud: "another-site" } }],
  ["an audience of two", { claims: { aud: ["another-site", "google-client", "microsoft-client"], azp: "another-site" } }],
  ["a token that has run out", { claims: { exp: past, iat: past - 3600, nbf: past - 3600 } }],
  ["another issuer", { claims: { iss: "https://accounts.example.com" } }],
  ["a key of somebody else's under the right name", { key: "forged" }],
  ["a key nobody has published", { key: "unknown" }],
  ["no signature", { unsigned: true }],
  ["a signature made with the client secret", { hmac: true }],
  ["a key address of its own", { ownKeys: true }],
  ["an issuer of another tenant", { claims: { iss: issuerOf(OTHER) } }, "microsoft"],
  ["another tenant than its issuer", { claims: { tid: OTHER } }, "microsoft"],
  ["the key of personal accounts for a company", { key: "personal" }, "microsoft"],
  ["a tenant that is an address", { claims: { tid: "../evil.example", iss: "https://login.microsoftonline.com/../evil.example/v2.0" } }, "microsoft"],
  ["no tenant", { claims: { tid: undefined } }, "microsoft"],
  ["no oid", { claims: { oid: undefined } }, "microsoft"],
];
for (const by of BOTH) for (const [name, wrong, only] of WRONG) if (!only || only === by) test(`${by}: ${name} lets nobody in`, async () => {
  const browser = new Browser(), to = await quiet(() => browser.signIn(by, PEOPLE[by], { next: "/pages/7", wrong }));
  assert.equal(to, `/login?oauth=failed&by=${by}&next=%2Fpages%2F7`);
  await nothing(browser);
  assert.ok(!asked.some((url) => url.includes("evil")), "and nothing asks at an address out of the token");
});

test("microsoft: a personal account, and a company's key for any company", async () => {
  assert.equal(await new Browser().signIn("microsoft", { ...PEOPLE.microsoft, tid: PERSONAL }, { wrong: { key: "personal" } }), "/home");
  assert.equal(await new Browser().signIn("microsoft", { ...PEOPLE.microsoft, tid: OTHER, email: "b@example.com" }), "/home");
  assert.deepEqual((await links()).map((a) => a.providerAccountId).sort(), [`${PERSONAL}.${OID}`, `${OTHER}.${OID}`].sort(), "the same oid in two tenants is two people");
});

for (const by of BOTH) test(`${by}: state, PKCE and the code count once, in the browser that asked`, async () => {
  const mine = new Browser(), page = await mine.press(by), back = agrees(page, PEOPLE[by]);
  // sent to somebody else: signing them in to a stranger's account
  const victim = new Browser();
  assert.equal(read((await quiet(() => victim.visit(back))).to).get("oauth"), "failed");
  // the victim has begun a trip of their own
  await victim.press(by);
  assert.equal(read((await quiet(() => victim.visit(back))).to).get("oauth"), "failed");
  const noState = new URL(back); noState.searchParams.delete("state");
  const kept = new Map(mine.jar);
  assert.equal(read((await quiet(() => mine.visit(noState))).to).get("oauth"), "failed");
  mine.jar = new Map([...kept].filter(([name]) => !name.includes("pkce")));
  assert.equal(read((await quiet(() => mine.visit(back))).to).get("oauth"), "failed");
  await nothing(victim); await nothing(mine);
  mine.jar = new Map(kept);
  assert.equal((await mine.visit(back)).to, "/home");
  assert.equal((await all()).length, 1);
  const thief = new Browser(); thief.jar = new Map(kept); // the same code once more, even with the cookies of the first time
  assert.equal(read((await quiet(() => thief.visit(back))).to).get("oauth"), "failed");
  assert.equal(await thief.whoIs(), null);
});

test("the cookies of a trip to Google are no good at Microsoft's address", async () => {
  const browser = new Browser(), back = agrees(await browser.press("google"), PEOPLE.google);
  back.pathname = back.pathname.replace("google", "microsoft-entra-id");
  assert.equal(await quiet(async () => (await browser.visit(back)).to), "/login?oauth=failed&by=microsoft");
  await nothing(browser);
});

// ---------- an address that has an account ----------
const IN = "/home", OUT = "/login?oauth=other-way&by=BY&next=%2Fsettings%2Faccount";
const SAME_ADDRESS: [name: string, by: Name, who: Partial<Person>, account: Partial<typeof users.$inferInsert>, to: string][] = [
  ["Gmail, confirmed on both sides", "google", { email: GMAIL, hd: undefined }, { email: GMAIL }, IN],
  ["a company's Workspace, confirmed on both sides", "google", {}, {}, IN],
  ["an account that never had a password", "google", {}, { passwordHash: null }, IN],
  ["an account whose address nobody confirmed", "google", {}, { emailVerified: null }, OUT],
  ["Google with an address at another company", "google", { hd: undefined }, {}, OUT],
  ["Google says a Workspace address is not confirmed", "google", { verified: false }, {}, OUT],
  ["Google says a Gmail address is not confirmed", "google", { email: GMAIL, hd: undefined, verified: false }, { email: GMAIL }, OUT],
  ["an address that only looks like Gmail", "google", { email: at("notgmail.com"), hd: undefined }, { email: at("notgmail.com") }, OUT],
  ["Microsoft, confirmed here", "microsoft", {}, {}, OUT],
  ["Microsoft, a personal account at Gmail", "microsoft", { email: GMAIL, tid: PERSONAL }, { email: GMAIL }, OUT],
];
for (const [name, by, who, account, to] of SAME_ADDRESS) test(`the same address, ${name}: ${to === IN ? "one account" : "not let in"}`, async () => {
  await person(account);
  const [before] = await all(), browser = new Browser();
  assert.equal(await browser.signIn(by, { ...PEOPLE[by], ...who }), to.replace("BY", by));
  assert.equal(await browser.whoIs(), to === IN ? "lin" : null);
  assert.deepEqual(await all(), [before], "the account stays as it was");
  assert.equal((await links()).length, to === IN ? 1 : 0);
});

test("whoever gets the address of a colleague who left does not get their account", async () => {
  await person({ email: "lin@example.com" });
  const same = { email: "lin@example.com", hd: "example.com" };
  assert.equal(await new Browser().signIn("google", { sub: "old", ...same }), "/home");
  assert.equal(read(await new Browser().signIn("google", { sub: "new", ...same })).get("oauth"), "other-way");
  assert.equal((await links()).length, 1);
});

for (const by of BOTH) test(`${by} without an address makes no account`, async () => {
  for (const email of [undefined, "", "no address"]) {
    const browser = new Browser();
    assert.equal(await browser.signIn(by, { ...PEOPLE[by], email }), `/login?oauth=no-email&by=${by}`);
    await nothing(browser);
  }
});

test("the account and its link are made together or not at all", async () => {
  await db.execute(sql`alter table accounts add constraint no_more check (false) not valid`);
  try {
    const browser = new Browser(), { result, log } = await logged(() => browser.signIn("google", PEOPLE.google));
    assert.equal(result, "/login?oauth=failed&by=google");
    assert.match(log, /"sqlstate":"23514"/);
    await nothing(browser);
  } finally { await db.execute(sql`alter table accounts drop constraint no_more`); }
  assert.equal(await new Browser().signIn("google", PEOPLE.google), "/home");
});

test("a cookie from before, live or over, neither gets a provider added nor keeps anyone out", async () => {
  await person({ email: "wei@example.com", id: "wei" });
  const browser = new Browser();
  assert.equal(await browser.withPassword("wei@example.com", "old-password"), "/home");
  assert.equal(await browser.signIn("google", PEOPLE.google), "/home");
  const mine = await browser.whoIs();
  assert.ok(mine && mine !== "wei");
  assert.deepEqual((await links()).map((a) => a.userId), [mine]);
});

// ---------- where to ----------
const WAYS: [next: string, to: string][] = [
  ["/connect?client_id=https%3A%2F%2Fclaude.ai%2Fx&state=a%26b", "/connect?client_id=https%3A%2F%2Fclaude.ai%2Fx&state=a%26b"],
  ["/onboarding?invite=tok", "/onboarding?invite=tok"],
  ["https://evil.example/x", "/home"], ["//evil.example/x", "/home"], ["/\\evil.example", "/home"], ["/.//evil.example", "/home"], ["javascript:alert(1)", "/home"],
];
for (const by of BOTH) for (const [next, to] of WAYS) test(`${by}: on the way to ${next} they get to ${to}`, async () => {
  assert.equal(await new Browser().signIn(by, PEOPLE[by], { next }), to);
  // and once they cancelled, or something went wrong
  const browser = new Browser();
  const cancelled = (await quiet(async () => browser.visit(cancels(await browser.press(by, next))))).to!;
  assert.equal(read(cancelled).get("oauth"), "cancelled");
  assert.equal(new URL(cancelled, SITE).pathname, "/login");
  assert.equal(read(cancelled).get("next"), to === "/home" ? null : to);
});

test("the address to come back to cannot be changed on the way", async () => {
  const browser = new Browser(), page = await browser.press("google", "/pages/7");
  for (const at of ["https://evil.example/", "//evil.example/", "http://localhost:3000.evil.example/"]) {
    browser.jar.set("authjs.callback-url", at);
    const to = (await quiet(async () => browser.visit(cancels(page)))).to!;
    assert.ok(to.startsWith("/login?") && !to.includes("evil"), to);
  }
});

test("someone invited to a company joins it when the address is the same one", async () => {
  await db.insert(invites).values({ orgId: "org", email: "lin@example.com", token: "tok", role: "rep", expiresAt: new Date(Date.now() + 60_000) });
  const { joinTeam } = await import("../../app/onboarding/actions"), { form } = await import("../test-session");
  const other = new Browser();
  assert.equal(await other.signIn("google", { sub: "2002", email: "wei@example.com", hd: "example.com" }, { next: "/onboarding?invite=tok" }), "/onboarding?invite=tok");
  await quiet(() => other.run(() => joinTeam(form({ token: "tok", myName: "" }))));
  assert.equal((await db.select().from(members)).length, 0);
  const invited = new Browser();
  assert.equal(await invited.signIn("microsoft", PEOPLE.microsoft, { next: "/onboarding?invite=tok" }), "/onboarding?invite=tok");
  await invited.run(() => joinTeam(form({ token: "tok", myName: "" })));
  assert.deepEqual((await db.select().from(members)).map((m) => m.userId), [await invited.whoIs()]);
});

// ---------- a provider that is down ----------
const never = () => new Promise<Response>(() => {});
const DOWN: [name: string, at: RegExp, by: Name][] = [
  ["its settings", /accounts\.google\.com\/\.well-known/, "google"], ["the token", /googleapis\.com\/token/, "google"], ["its keys", /certs$/, "google"],
  ["its settings", /common\/v2\.0\/\.well-known/, "microsoft"], ["the token", /oauth2\/v2\.0\/token/, "microsoft"], ["its keys", /discovery\/v2\.0\/keys/, "microsoft"], ["the company's settings", new RegExp(`${COMPANY}/v2`), "microsoft"],
];
for (const [name, at, by] of DOWN) test(`${by} does not answer when asked for ${name}: they are told, and nothing is made`, async () => {
  for (const answer of [async () => Response.json({}, { status: 503 }), async () => { throw new TypeError("fetch failed"); }]) {
    instead.clear();
    const browser = new Browser();
    let page = await browser.press(by, "/pages/7");
    instead.set(at, answer);
    if (/settings/.test(name) && !name.includes("company")) page = await quiet(() => browser.press(by, "/pages/7"));
    const to = page.origin === SITE ? page.pathname + page.search : await quiet(async () => (await browser.visit(agrees(page, PEOPLE[by]))).to);
    assert.equal(to, `/login?oauth=down&by=${by}&next=%2Fpages%2F7`);
    await nothing(browser);
  }
});

test("a provider that takes the request and never answers is waited for five seconds", async () => {
  const { fetchWithin } = await import("../net/fetch-within");
  assert.ok(fetchWithin); // every request goes through it: lint-rules.config.mjs refuses any other
  const waited: number[] = [], timeout = AbortSignal.timeout.bind(AbortSignal);
  mock.method(AbortSignal, "timeout", (ms: number) => { waited.push(ms); return timeout(Math.min(ms, 20)); });
  const hangs = (url: string) => /certs$/.test(url);
  const answered = globalThis.fetch;
  mock.method(globalThis, "fetch", (url: string, init: RequestInit) => (hangs(String(url)) ? Promise.race([never(), new Promise<Response>((_, no) => init.signal!.addEventListener("abort", () => no(init.signal!.reason)))]) : answered(url, init)));
  const browser = new Browser();
  assert.equal(await quiet(() => browser.signIn("google", PEOPLE.google)), "/login?oauth=down&by=google");
  assert.ok(waited.length >= 3 && waited.every((ms) => ms === 5_000), String(waited));
  await nothing(browser);
});

test("the log says what went wrong without a word of who, or of the code and the tokens", async () => {
  const MARKED: Person = { sub: "MARK-sub", email: "mark@example.com", name: "MARK-name" }, id = "ffffffff-dead-4000-8000-00000000beef";
  const lines: string[] = [], codes: string[] = [];
  const go = async (by: Name, who: Person, wrong: Wrong = {}, change = (u: URL) => u) => {
    const browser = new Browser(), back = agrees(await browser.press(by), who, wrong);
    codes.push(back.searchParams.get("code")!, back.searchParams.get("state")!);
    lines.push((await logged(() => browser.visit(change(back)))).log);
  };
  await go("google", MARKED, { key: "forged" });
  await go("google", MARKED, { claims: { nonce: "MARK-nonce" } });
  await go("google", MARKED, {}, (u) => { u.searchParams.set("state", "MARK-state"); return u; });
  await go("google", MARKED, {}, (u) => { u.searchParams.set("code", "MARK-code"); return u; });
  await go("google", MARKED, {}, (u) => { u.searchParams.set("error", "MARK-error"); u.searchParams.set("error_description", "mark@example.com"); return u; });
  await go("microsoft", { sub: id, tid: id, email: "mark@example.com", name: "MARK-name" }, { claims: { aud: "MARK-aud" } });
  await go("microsoft", { sub: id, tid: id, email: "mark@example.com" }, { claims: { oid: "MARK-oid" } });
  await db.execute(sql`alter table users rename to users_gone`);
  try { await go("google", MARKED); } finally { await db.execute(sql`alter table users_gone rename to users`); }
  for (const [i, log] of lines.entries()) {
    assert.match(log, /\[webdeck\] sign-in /, `case ${i} is in the log`);
    assert.doesNotMatch(log, /MARK|mark@|dead-4000|their-access|their-refresh|eyJ|client-?secret|google-secret/i);
    for (const code of codes) assert.ok(!log.includes(code));
  }
});

// ---------- the sign-in page ----------
test("Auth.js absolute callback keeps the invitation in all three forms unless next takes precedence", async () => {
  const browser = new Browser(), path = "/invite/7?from=a%2Fb#join";
  const { to } = await browser.visit(new URL("/api/auth/signin?" + new URLSearchParams({ callbackUrl: path }), SITE));
  const callbackUrl = read(to).get("callbackUrl");
  assert.equal(callbackUrl, SITE + path);
  for (const [params, expected] of [
    [{ callbackUrl }, path],
    [{ callbackUrl, next: "/pages/7" }, "/pages/7"],
    [{ callbackUrl: "/bad path", next: "/pages/a b" }, "/pages/a%20b"],
  ] as const) {
    const { html } = await browser.page("login", params);
    assert.deepEqual(Array.from(html.matchAll(/name="next" value="([^"]*)"/g), m => m[1]), Array(3).fill(expected));
  }
});

test("login rejects foreign, malformed and protocol-relative callbacks", async () => {
  const browser = new Browser();
  const spoofed = await new Browser("evil.test").page("login", { callbackUrl: "http://evil.test/x" });
  assert.match(spoofed.html, /name="next" value="\/home"/);
  for (const callbackUrl of ["https://evil.test/x", "//evil.test/x", "//same.site/x", "http://localhost:3001/x",
    "https://localhost:3000/x", "http://evil.test@localhost:3000/x", SITE + "@evil.test/x", SITE + "/.//evil.test", "http://[bad"]) {
    const { html } = await browser.page("login", { callbackUrl });
    assert.equal(html.match(/name="next" value="\/home"/g)?.length, 3, callbackUrl);
  }
});

test("email first, then password and an explicit link request, keeping the invitation", async () => {
  const browser = new Browser();
  for (const [lang, heading, button] of [["zh", "登录 Allpage", "用邮箱继续"], ["en", "Sign in to Allpage", "Continue with Email"]]) {
    browser.jar.set("lang", lang);
    const { html } = await browser.page("login", { callbackUrl: "/invite/7" });
    assert.ok(html.includes(heading) && html.includes(button));
    assert.doesNotMatch(html, /type="password"|发送邮件登录链接|Send login link/);
    assert.ok(html.indexOf(button) < html.indexOf("Google") && html.indexOf("Google") < html.indexOf("Microsoft"));
    assert.ok(html.indexOf("Microsoft") < html.indexOf("mode=register"));
    assert.equal(html.match(/name="next" value="\/invite\/7"/g)?.length, 3);
  }
  browser.jar.set("lang", "zh");
  for (const params of [{ email: "lin@example.com" }, { error: "Verification" }, { oauth: "other-way", by: "google" }, { own: "left" }, { pw: "changed" }] as Record<string, string>[]) {
    const { html } = await browser.page("login", { ...params, next: "/invite/7" });
    assert.match(html, /type="password"/);
    assert.match(html, /mode=forgot&amp;next=%2Finvite%2F7/);
    assert.match(html, />发送邮件登录链接</);
    assert.match(html, params.email ? /value="lin@example.com"/ : /role="alert"/);
  }
  assert.equal(mails.length, 0);
});

test("the buttons stand on the three pages one signs in at, in both languages, and nowhere else", async () => {
  const browser = new Browser();
  for (const mode of ["", "register", "link"]) {
    const { html } = await browser.page("login", { mode, next: "/pages/7" });
    assert.ok(html.includes("使用 Google 账号登录") && html.includes("使用 Microsoft 账号登录"), mode);
    assert.equal(html.includes("或用邮箱"), !!mode);
    assert.equal(html.match(/name="next" value="\/pages\/7"/g)?.length, 3);
    assert.doesNotMatch(html, /(?:src|href)="https?:/);
  }
  assert.ok(!(await browser.page("login", { mode: "forgot" })).html.includes("Google"));
  browser.jar.set("lang", "en");
  const { html } = await browser.page("login");
  assert.ok(html.includes("Sign in with Google") && html.includes("Sign in with Microsoft") && !html.includes("or use your email"));
});

test("every reason is told in words, in both languages, and what the address says is not repeated", async () => {
  const browser = new Browser();
  for (const lang of ["zh", "en"]) {
    browser.jar.set("lang", lang);
    const seen = new Set<string>();
    for (const oauth of ["down", "cancelled", "failed", "no-email", "other-way", "ended"]) {
      const { html } = await browser.page("login", { oauth, by: "microsoft" });
      const said = /role="alert"[^>]*>([^<]+)</.exec(html)?.[1];
      assert.ok(said?.includes("Microsoft") && !said.includes("{"), `${lang} ${oauth}: ${said}`);
      seen.add(said!);
    }
    assert.equal(seen.size, 6);
  }
  // the names it gives are the ones people find on the pages; the button they used is named without saying whose it is
  for (const lang of ["zh", "en"] as const) {
    browser.jar.set("lang", lang);
    const said = /role="alert"[^>]*>([^<]+)</.exec((await browser.page("login", { oauth: "other-way", by: "google" })).html)![1];
    for (const name of ["发送邮件登录链接", "个人账号"]) assert.ok(said.includes(translate(lang, name)), `${lang} ${name}: ${said}`);
    assert.ok(said.includes(lang === "zh" ? "点你以前用的那个按钮" : "choose the button you used") && !said.includes("Microsoft"), said);
  }
  for (const params of [{ oauth: "<b>x", by: "google" }, { oauth: "toString", by: "google" }, { oauth: "down", by: "evil" }]) assert.doesNotMatch((await browser.page("login", params as never)).html, /role="alert"/);
});

test("at another address of the site there are no buttons, and pressing one goes nowhere", async () => {
  const elsewhere = new Browser("allpage-preview.example");
  assert.doesNotMatch((await elsewhere.page("login")).html, /Google|Microsoft/);
  assert.equal((await elsewhere.press("google")).pathname, "/login");
});

test("someone new who signs in while the address is free finds a mail link asking for a password, and then the provider is off", async () => {
  // a stranger comes first, with an address Microsoft does not vouch for
  const stranger = new Browser();
  assert.equal(await stranger.signIn("microsoft", { ...PEOPLE.microsoft, email: "victim@example.com" }), "/home");
  const [u] = await all(), victim = new Browser();
  assert.equal(await victim.mailLink("victim@example.com"), "/login?sent=1");
  const page = await victim.visit(new URL(/http\S+/.exec(mails.at(-1)!.text)![0]));
  assert.ok(page.html.includes("Microsoft 登录会解绑") && page.html.includes("登录连接的 AI 应用要重新连接"), page.html);
  assert.equal(await victim.whoIs(), null);
  assert.equal(await stranger.whoIs(), u.id);
  await victim.saveFirst(page.html, "my-password");
  assert.equal(await victim.whoIs(), u.id);
  assert.equal(await stranger.whoIs(), null);
  assert.deepEqual(await links(), []);
  assert.equal(read(await stranger.signIn("microsoft", { ...PEOPLE.microsoft, email: "victim@example.com" })).get("oauth"), "other-way");
});

test("a provider's address answers nothing but what it should", async () => {
  const { GET } = await import("../../app/api/auth/[...nextauth]/route");
  const browser = new Browser();
  for (const path of ["callback/google", "callback/microsoft-entra-id"]) for (const query of ["", "?code=x", "?state=x&code=x", "?error=server_error"]) {
    const res = (await quiet(() => browser.run(() => GET(new NextRequest(`${SITE}/api/auth/${path}${query}`))))).value!;
    assert.equal(res.status, 302, path + query);
    assert.match(res.headers.get("location")!, /\/login\?oauth=failed&by=/);
  }
  await nothing(browser);
});

test("someone without a password who signs up again is told of the button they used, and not whose it is", async () => {
  await new Browser().signIn("microsoft", PEOPLE.microsoft);
  const said = await new Browser().register("lin@example.com", "new-password");
  assert.ok(said?.includes("点你以前用的那个按钮") && said.includes("忘记密码"), said);
  assert.doesNotMatch(said!, /Google|Microsoft/);
});

test("a wrong password says the same to everybody, and names the buttons that are there", async () => {
  await person(); await new Browser().signIn("microsoft", { ...PEOPLE.microsoft, email: "wei@example.com" });
  const { passwordLogin } = await import("../../app/(auth)/login/actions"), { form } = await import("../test-session");
  const said = async (email: string, lang = "zh") => { const b = new Browser(); b.jar.set("lang", lang); const { value } = await b.run(() => passwordLogin(null, form({ email, password: "not-it" }))); return { error: value!.error, who: value!.who }; };
  const mine = await said("lin@example.com");
  assert.deepEqual(mine, { error: "邮箱或密码不正确。如果以前用 {who} 登录，请点下方对应的按钮。", who: "Google 或 Microsoft" });
  for (const email of ["wei@example.com", "nobody@example.com"]) assert.deepEqual(await said(email), mine);
  assert.equal((await said("lin@example.com", "en")).who, "Google or Microsoft");
  const secret = process.env.GOOGLE_CLIENT_SECRET; delete process.env.GOOGLE_CLIENT_SECRET;
  try { assert.equal((await said("lin@example.com")).who, "Microsoft"); } finally { process.env.GOOGLE_CLIENT_SECRET = secret; }
});

test("an account that is taken away while its owner comes back is not made again by half", async () => {
  await db.execute(sql`create function away() returns trigger language plpgsql as 'begin delete from users where id = new.user_id; return null; end'`);
  await db.execute(sql`create trigger away after insert on accounts for each row execute function away()`);
  try { assert.equal(read((await quiet(async () => new Browser().signIn("google", PEOPLE.google)))).get("oauth"), "failed"); } finally { await db.execute(sql`drop function away cascade`); }
  assert.deepEqual([await all(), await links()], [[], []]);
});
