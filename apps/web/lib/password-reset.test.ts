// "Forgot password?": from the form to the mail, its link and the new password. The site's own actions and pages and Auth.js
// run against a real database; only Resend's answer is made up. A device is the session cookie its browser holds.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "./db";
import { apiTokens, members, orgs, rateLimits, users, verificationTokens } from "./db/schema";
import { DICT } from "./i18n/dict";
import { hashUserPassword } from "./password";

const SITE = "https://allpage.example", EMAIL = "lin@example.com", OLD = "old-password", NEW = "new-password";
const OFFICE = "203.0.113.7", HOME = "198.51.100.4";
process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = SITE;
delete process.env.RESEND_BASE_URL;

let login: typeof import("../app/(auth)/login/actions");
let LoginPage: typeof import("../app/(auth)/login/page").default;
let account: typeof import("../app/(admin)/settings/account/actions");
let auth: typeof import("./auth");
let tenant: typeof import("./tenant");
let oldHash: string;
let mails: { to: string; subject: string; html: string; text: string }[] = [], logged: string[] = [];
let answer: () => Promise<Response>;
before(async () => {
  await migrated();
  [login, { default: LoginPage }, account, auth, tenant] = await Promise.all([import("../app/(auth)/login/actions"), import("../app/(auth)/login/page"), import("../app/(admin)/settings/account/actions"), import("./auth"), import("./tenant")]);
  oldHash = await hashUserPassword(OLD);
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
});
beforeEach(async () => {
  mock.restoreAll(); mails = []; logged = [];
  answer = async () => Response.json({ id: "1" });
  mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    assert.equal(String(url), "https://api.resend.com/emails");
    mails.push(JSON.parse(String(init?.body)));
    return answer();
  });
  for (const k of ["error", "warn", "log", "info"] as const) mock.method(console, k, (...a: unknown[]) => { logged.push(format(...a)); });
  await db.delete(rateLimits); await db.delete(verificationTokens); await db.delete(users);
  await db.insert(users).values([{ id: "lin", email: EMAIL, passwordHash: oldHash }, { id: "wei", email: "wei@example.com" }]);
  await db.insert(members).values(["lin", "wei"].map((userId) => ({ orgId: "org", userId, role: "admin" as const })));
});

const on = <T>(session: string, run: () => Promise<T>, from = OFFICE, headers: Record<string, string> = {}) => actAs("", run, { session, headers: { "x-forwarded-for": from, ...headers }, cookies: { lang: "zh" } });
const address = (to?: URL) => (to ? to.pathname + to.search : undefined);
/** Asks for a reset mail: where the browser goes, or what the form says. */
async function ask(email = EMAIL, { from = OFFICE, session = "", next = "", headers = {} }: { from?: string; session?: string; next?: string; headers?: Record<string, string> } = {}) {
  const { to, value } = await on(session, () => login.sendReset(null, form({ email, next })), from, headers);
  return address(to) ?? value!.error;
}
const linkIn = (mail: { text: string }) => new URL(mail.text.match(/https?:\S+/)![0]);
async function link(email = EMAIL) { await ask(email); return linkIn(mails.at(-1)!); }
async function save(at: URL, password = NEW, confirm = password, session = "", revoke = false) {
  const { to, value, session: held } = await on(session, () => login.setNewPassword(null, form({ token: at.searchParams.get("token")!, next: at.searchParams.get("next") ?? "", password, confirm, ...(revoke ? { revoke: "on" } : {}) })));
  return { says: address(to) ?? value!.error, session: held };
}
const signIn = (password: string, from = OFFICE) => on("", () => login.passwordLogin(null, form({ email: EMAIL, password })), from);
const whoIs = async (session: string) => (await on(session, () => tenant.currentUser())).value?.id ?? null;
const open = (at: URL, session = "") => on(session, () => LoginPage({ searchParams: Promise.resolve(Object.fromEntries(at.searchParams)) }));
const later = (minutes: number) => db.update(verificationTokens).set({ expires: sql`${verificationTokens.expires} - ${minutes} * interval '1 minute'` });
const lin = async () => (await db.select().from(users).where(eq(users.id, "lin")))[0];

const SENT = "/login?sent=reset", OVER = "/login?mode=forgot&error=1";

test("a forgotten password: the mail's link sets a new one, signs this device in and the others out", async () => {
  const other = (await signIn(OLD)).session;
  assert.equal(await whoIs(other), "lin");
  const at = await link();
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, EMAIL);
  const { value, to } = await open(at);
  assert.ok(value && !to);
  const { says, session } = await save(at);
  assert.equal(says, "/home");
  assert.equal(await whoIs(session), "lin");
  assert.equal(await whoIs(other), null);
  assert.equal((await signIn(OLD)).value?.error, "邮箱或密码不正确。");
  assert.equal(address((await signIn(NEW)).to), "/home");
});

test("someone signed in by an email link, who does not know the password, resets it too", async () => {
  const { session: here } = await actAs("lin", async () => {});
  assert.equal(address((await on(here, () => account.setPassword(form({ current: "", password: NEW, confirm: NEW })))).to), "/settings/account?pw=wrong");
  assert.ok((await open(new URL(`${SITE}/login?mode=forgot&next=/settings/account`), here)).value, "the form opens, also signed in");
  assert.equal(await ask(EMAIL, { session: here, next: "/settings/account" }), "/login?sent=reset&next=%2Fsettings%2Faccount");
  const at = linkIn(mails[0]);
  assert.ok((await open(at, here)).value, "and so does the link");
  const { says, session } = await save(at, NEW, NEW, here);
  assert.equal(says, "/settings/account");
  assert.equal(await whoIs(session), "lin");
  assert.equal(await whoIs(here), null);
});

test("the connections of Claude stay unless the box is ticked, or nobody had confirmed the address: then they may be a stranger's", async () => {
  for (const [emailVerified, revoke] of [[new Date(), false], [new Date(), true], [null, false]] as const) {
    await db.update(users).set({ passwordHash: oldHash, emailVerified, pendingEmail: "x@example.com" }).where(eq(users.id, "lin"));
    await db.insert(apiTokens).values({ orgId: "org", userId: "lin", name: "laptop", prefix: "wd_x", hash: `hash-${emailVerified}` });
    const at = await link(), page = JSON.stringify((await open(at)).value, (k, v) => (k === "_owner" || k === "type" || typeof v === "bigint" ? undefined : v));
    assert.equal(page.includes('"name":"laptop","space":"Kaiyue"'), !!emailVerified, "the box is there when there is a choice");
    assert.equal((await save(at, NEW, NEW, "", revoke)).says, "/home");
    const [token] = await db.select().from(apiTokens);
    assert.deepEqual([!token.revokedAt, (await lin()).pendingEmail, !!(await lin()).emailVerified], [!!emailVerified && !revoke, null, true]);
    await db.delete(apiTokens);
  }
});

test("an account that never had a password gets its first one", async () => {
  assert.equal((await save(await link("wei@example.com"))).says, "/home");
});

/** What the form says about an address with an account and one without: the same, or the test fails. */
async function says() {
  const [known, unknown] = [await ask(), await ask("nobody@example.com")];
  assert.equal(known, unknown);
  return known;
}
const NOT_SENT = "重设密码的邮件没有发出去。请稍后再试。", UNSURE = "不确定重设密码的邮件有没有发出去。请先看看邮箱，也看看垃圾邮件；没有收到再重试。";

test("an unknown address gets the same answer, and a mail that says there is no account", async () => {
  assert.equal(await says(), SENT);
  assert.deepEqual(mails.map((m) => m.to), [EMAIL, "nobody@example.com"]);
  assert.match(mails[1].text, /还没有 Allpage 账号/);
  assert.equal(linkIn(mails[1]).search, "?mode=register");
  assert.equal((await db.select().from(verificationTokens)).length, 1);
  assert.equal(await ask("not an address"), "请填写有效的邮箱。");
});

test("a mail that did not go out, or may not have, is never called sent, and the log names nobody", async () => {
  answer = async () => Response.json({ statusCode: 403, name: "validation_error", message: `${EMAIL} may not` }, { status: 403 });
  assert.equal(await says(), NOT_SENT);
  answer = async () => { throw new TypeError(`fetch failed: ${EMAIL}`); };
  assert.equal(await says(), UNSURE);
  assert.match(logged.join("\n"), /^\[webdeck\] password reset mail .*"code":"HTTP-403-validation_error"/);
  assert.doesNotMatch(logged.join("\n"), /example\.com|token/);
  for (const said of [NOT_SENT, UNSURE]) assert.ok(DICT[said]);
});

test("without a mail service the live site says that nothing was sent", async () => {
  delete process.env.RESEND_API_KEY; process.env.VERCEL = "1";
  try { assert.equal(await says(), NOT_SENT); } finally { process.env.RESEND_API_KEY = "fake"; delete process.env.VERCEL; }
  assert.equal(mails.length, 0);
  assert.match(logged.join("\n"), /mail is not configured/);
  assert.doesNotMatch(logged.join("\n"), /example\.com|token/);
});

test("a link works once, and every other link sent before it is over with it", async () => {
  const first = await link(), second = await link();
  assert.equal((await save(second)).says, "/home");
  for (const at of [second, first]) {
    assert.equal(address((await open(at)).to), OVER);
    assert.equal((await save(at, "third-password")).says, OVER);
  }
  assert.equal(address((await signIn(NEW)).to), "/home");
});

test("two uses at the same moment set one password", async () => {
  const at = await link(), says = (await Promise.all([save(at, "first-password"), save(at, "second-password")])).map((s) => s.says);
  assert.deepEqual(says.sort(), ["/home", OVER].sort());
  assert.equal((await lin()).sessionVersion, 1);
});

test("a password changed in the settings ends the links sent before", async () => {
  const at = await link(), { session } = await signIn(OLD);
  await on(session, () => account.setPassword(form({ current: OLD, password: NEW, confirm: NEW })));
  assert.equal((await save(at, "third-password")).says, OVER);
});

test("a link is over after thirty minutes, and an invented one never counts", async () => {
  const at = await link();
  await later(29);
  assert.ok((await open(at)).value);
  await later(1);
  assert.equal(address((await open(at)).to), OVER);
  assert.equal((await save(at)).says, OVER);
  assert.equal((await save(new URL(`${SITE}/login?mode=reset&token=invented`))).says, OVER);
  assert.equal((await lin()).passwordHash, oldHash);
});

test("a weak or mistyped password is refused and leaves the link usable", async () => {
  const at = await link();
  assert.equal((await save(at, "short")).says, "密码至少 {n} 位。");
  assert.equal((await save(at, NEW, "something-else")).says, "两次输入的密码不一致。");
  assert.equal((await lin()).passwordHash, oldHash);
  assert.equal((await save(at)).says, "/home");
});

test("three mails to an address, and ten requests from a network, whether there is an account or not", async () => {
  const WAIT = /^请求次数太多。请等 15 分钟再试/;
  for (const email of [EMAIL, "nobody@example.com"]) {
    for (let i = 0; i < 3; i++) assert.equal(await ask(email, { from: `192.0.2.${i}` }), SENT);
    assert.match((await ask(email, { from: "192.0.2.9" }))!, WAIT);
  }
  assert.equal(mails.length, 6);
  for (let i = 0; i < 10; i++) assert.equal(await ask(`someone${i}@example.com`), SENT);
  assert.match((await ask("wei@example.com"))!, WAIT);
  assert.equal(await ask("wei@example.com", { from: HOME }), SENT);
  await db.update(rateLimits).set({ windowStart: sql`${rateLimits.windowStart} - interval '16 minutes'` });
  assert.equal(await ask(), SENT);
});

test("when requests cannot be counted no mail goes out, and the form says so", async () => {
  await db.execute(sql`alter table rate_limits rename to rate_limits_gone`);
  try { assert.equal(await ask(), NOT_SENT); } finally { await db.execute(sql`alter table rate_limits_gone rename to rate_limits`); }
  assert.equal(mails.length, 0);
  assert.doesNotMatch(logged.join("\n"), /example\.com/);
});

test("a new password ends the wait after too many wrong ones, on every network", async () => {
  for (const from of [OFFICE, HOME]) {
    for (let i = 0; i < 10; i++) await signIn("no", from);
    assert.match((await signIn(OLD, from)).value!.error, /^密码输错次数太多/);
  }
  assert.equal((await save(await link())).says, "/home");
  for (const from of [OFFICE, HOME]) assert.equal(address((await signIn(NEW, from)).to), "/home");
});

test("the link leads to the configured address, whatever host the request names", async () => {
  await ask(EMAIL, { headers: { "x-forwarded-host": "evil.example", origin: "https://evil.example" } });
  assert.equal(linkIn(mails[0]).origin, SITE);
  assert.ok(mails[0].html.includes(`href="${SITE}/login?`));
  assert.doesNotMatch(JSON.stringify(mails[0]), /evil/);
});

test("only a digest is stored, and Auth.js signs nobody in with a reset link", async () => {
  const token = (await link()).searchParams.get("token")!, [row] = await db.select().from(verificationTokens);
  assert.match(row.token, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(row).includes(token));
  const GET = auth.handlers.GET as (req: NextRequest) => Promise<Response>;
  for (const email of [EMAIL, row.identifier]) for (const t of [token, row.token]) {
    const res = await GET(new NextRequest(`http://localhost:3000/api/auth/callback/resend?token=${t}&email=${encodeURIComponent(email)}`));
    assert.ok(!res.headers.getSetCookie().some((c) => c.includes("session-token=ey")));
  }
  assert.equal((await db.select().from(users)).length, 2);
});

test("the mail is in the language of the page it was asked from", async () => {
  await ask();
  assert.equal(mails[0].subject, "重设 Allpage 密码");
  await actAs("", () => login.sendReset(null, form({ email: EMAIL })), { session: "", cookies: { lang: "en" } });
  assert.equal(mails[1].subject, DICT["重设 Allpage 密码"]);
  assert.doesNotMatch(mails[1].html + mails[1].text, /\p{Script=Han}/u);
});
