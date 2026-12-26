// Setting a password and moving the sign-in address: the account page, the mail's link and the page that confirms an address. The site's own
// actions, pages and routes run against a real database; only Resend's answer is made up. A device is the session cookie its browser holds.
import { actAs, form, shown } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { newEmailChange } from "./account";
import { membershipForToken } from "./api-auth";
import { hashToken } from "./api-tokens";
import { db } from "./db";
import { apiTokens, members, orgs, rateLimits, users, verificationTokens } from "./db/schema";
import { DICT } from "./i18n/dict";
import { hashUserPassword } from "./password";

const SITE = "https://allpage.example", PAGE = "/settings/account", CONFIRM = `${SITE}/api/account/confirm-email`;
const LIN = "lin@example.com", WEI = "wei@example.com", NEXT = "next@example.com", OLD = "old-password", NEW = "new-password";
process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = SITE;
delete process.env.RESEND_BASE_URL;

let login: typeof import("../app/(auth)/login/actions");
let account: typeof import("../app/(admin)/settings/account/actions");
let accountPage: typeof import("../app/(admin)/settings/account/page").default;
let confirmEmail: typeof import("../app/api/account/confirm-email/route");
let tenant: typeof import("./tenant");
let oldHash: string;
let mails: { to: string; subject: string; html: string; text: string }[] = [], logged: string[] = [];
let answer: () => Promise<Response>;
before(async () => {
  await migrated();
  [login, account, { default: accountPage }, confirmEmail, tenant] = await Promise.all([import("../app/(auth)/login/actions"), import("../app/(admin)/settings/account/actions"),
    import("../app/(admin)/settings/account/page"), import("../app/api/account/confirm-email/route"), import("./tenant")]);
  oldHash = await hashUserPassword(OLD);
  await db.insert(orgs).values([{ id: "one", name: "Kaiyue", slug: "kaiyue" }, { id: "two", name: "Borealis", slug: "borealis" }]);
});
/** Lin has a password. Wei signs in with links and has none. */
beforeEach(async () => {
  mock.restoreAll(); mails = []; logged = [];
  answer = async () => Response.json({ id: "1" });
  mock.method(globalThis, "fetch", async (_: unknown, init?: RequestInit) => { mails.push(JSON.parse(String(init?.body))); return answer(); });
  for (const k of ["error", "warn", "log", "info"] as const) mock.method(console, k, (...a: unknown[]) => { logged.push(format(...a)); });
  await db.delete(rateLimits); await db.delete(verificationTokens); await db.delete(users);
  await db.insert(users).values([{ id: "lin", email: LIN, passwordHash: oldHash, emailVerified: new Date() }, { id: "wei", email: WEI, emailVerified: new Date() }]);
  await db.insert(members).values(["lin", "wei"].flatMap((userId) => ["one", "two"].map((orgId) => ({ orgId, userId, role: "admin" as const }))));
});

const on = <T>(session: string, run: () => Promise<T>, lang = "zh") => actAs("", run, { session, headers: { "x-forwarded-for": "203.0.113.7" }, cookies: { lang } });
const device = async (userId: string) => (await actAs(userId, async () => {})).session;
const whoIs = async (session: string) => (await on(session, () => tenant.currentUser())).value?.id ?? null;
const stored = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0];
const address = (to?: URL) => (to ? to.pathname + to.search : undefined);
const change = (session: string, fields: Record<string, string> = {}) => on(session, () => account.setPassword(form({ current: OLD, password: NEW, confirm: NEW, ...fields })));
const move = (session: string, current: string) => on(session, () => account.requestEmailChange(form({ email: NEXT, current })));
const linkIn = (mail: { text: string }) => new URL(mail.text.match(/https?:\S+/)![0]);
const tokenIn = (mail: { text: string }) => linkIn(mail).searchParams.get("token")!;
const ask = async (session: string, lang = "zh") => (await on(session, () => account.sendPasswordLink(), lang)).value!;
/** Saves a password on the page a mail's link opens. */
const save = async (mail: { text: string }, password = NEW, session = "") => {
  const { to, session: held } = await on(session, () => login.setNewPassword(null, form({ token: tokenIn(mail), next: linkIn(mail).searchParams.get("next") ?? "", password, confirm: password })));
  return { to: address(to), session: held };
};
const OVER = `/login?mode=forgot&error=1&next=${encodeURIComponent(PAGE)}`;
const words = async (session: string, search: Record<string, string> = {}, lang = "zh") => shown((await on(session, () => accountPage({ searchParams: Promise.resolve(search) }), lang)).value).join("\n");
/** A change of address that waits for its button. */
async function waiting(userId: string) {
  const { token, hash, expiresAt } = newEmailChange(new Date());
  await db.update(users).set({ pendingEmail: NEXT, pendingEmailHash: hash, pendingEmailExpires: expiresAt }).where(eq(users.id, userId));
  return token;
}
const confirm = async (method: "GET" | "POST", token: string, lang = "zh") => {
  const request = method === "GET" ? new NextRequest(`${CONFIRM}?token=${token}`) : new NextRequest(CONFIRM, { method, body: form({ token }) });
  const { value } = await on("", () => confirmEmail[method](request), lang);
  return { status: value!.status, html: await value!.text() };
};
const TOKENS = { one: `wd_${"a".repeat(40)}`, two: `wd_${"b".repeat(40)}` };
const connect = (userId: string) => db.insert(apiTokens).values(Object.entries(TOKENS).map(([orgId, token]) => ({ orgId, userId, name: `laptop-${orgId}`, prefix: token.slice(0, 10), hash: hashToken(token) })));
const connected = async () => (await Promise.all(Object.values(TOKENS).map((t) => membershipForToken(`Bearer ${t}`)))).filter(Boolean).length;

test("a first password: the account page mails a link, and the page it opens sets the password and signs in there", async () => {
  const here = await device("wei"), said = await ask(here);
  assert.deepEqual(said, { sent: true, says: `邮件已发到 ${WEI}。打开里面的链接就能设置密码，30 分钟内有效，只能用一次。没有收到？先看看垃圾邮件。` });
  assert.deepEqual(mails.map((m) => [m.to, m.subject]), [[WEI, "设置 Allpage 密码"]]);
  assert.equal(await whoIs(here), "wei", "asking changes nothing");
  assert.equal((await stored("wei")).passwordHash, null);
  const { to, session } = await save(mails[0]);
  assert.equal(to, PAGE);
  assert.equal(await whoIs(session), "wei");
  assert.equal(await whoIs(here), null);
  assert.equal(address((await on("", () => login.passwordLogin(null, form({ email: WEI, password: NEW })))).to), "/home");
});

test("its link works once, also when two press at the same moment, and ends the links sent before", async () => {
  const here = await device("wei");
  await ask(here); await ask(here);
  const ends = await Promise.all([save(mails[1]), save(mails[1])]);
  assert.deepEqual(ends.map((e) => e.to).sort(), [OVER, PAGE].sort());
  assert.equal((await save(mails[0], "third-password")).to, OVER);
  assert.equal((await stored("wei")).sessionVersion, 1);
});

test("its link is over once the address has changed", async () => {
  await ask(await device("wei"));
  await db.update(users).set({ email: NEXT }).where(eq(users.id, "wei"));
  assert.equal((await save(mails[0])).to, OVER);
  assert.equal((await stored("wei")).passwordHash, null);
});

test("the mail for a first password says who asked and what to do, in the language of the page", async () => {
  const here = await device("wei");
  await ask(here); await ask(here, "en");
  assert.match(mails[0].text, /^点击下面的按钮设置新密码\n/);
  assert.match(mails[0].text, /30 分钟内有效，只能用一次。这封邮件是从已登录你账号的设备上申请的。/);
  assert.equal(mails[1].subject, "Set your Allpage password");
  assert.match(mails[1].text, /A device signed in to your account asked for this email\./);
  assert.doesNotMatch(mails[1].html + mails[1].text, /\p{Script=Han}/u);
});

test("a mail that did not go out, may not have, or is one too many is said to be that, and the log names nobody", async () => {
  const here = await device("wei");
  answer = async () => Response.json({ statusCode: 403, name: "validation_error", message: `${WEI} may not` }, { status: 403 });
  assert.deepEqual(await ask(here), { sent: false, says: "设置密码的邮件没有发出去，密码还没有设置。请稍后再试。" });
  answer = async () => { throw new TypeError(`fetch failed: ${WEI}`); };
  assert.deepEqual(await ask(here), { sent: false, says: "不确定设置密码的邮件有没有发出去。请先看看邮箱，也看看垃圾邮件；没有收到再重试。" });
  assert.equal((await ask(here, "en")).says, "We can't tell whether the email was sent. Check your inbox and spam folder first, and try again only if it isn't there.");
  assert.match((await ask(here)).says, /^请求次数太多。请等 15 分钟再试/);
  assert.equal(mails.length, 3);
  assert.doesNotMatch(logged.join("\n"), /example\.com|token/);
});

test("the form for a new password asks for the current one, and an account without one gets the button for the mail", async () => {
  const wei = await device("wei"), lin = await device("lin");
  const { to, session } = await change(wei, { current: "" });
  assert.equal(address(to), `${PAGE}?pw=none`);
  assert.equal(session, wei);
  assert.equal((await stored("wei")).passwordHash, null);
  assert.match(await words(wei, { pw: "none" }), new RegExp(`为了确认是你本人，我们会把一个链接发到 ${WEI}。`));
  assert.doesNotMatch(await words(wei), /new-password|current-password/);
  assert.match(await words(lin), /当前密码\ncurrent[\s\S]*新密码（至少 8 位）/);
  assert.equal(address((await on(lin, () => account.sendPasswordLink())).to), PAGE);
  assert.deepEqual(mails, []);
});

test("a new sign-in address takes the current password, and the dialog says so to an account without one", async () => {
  const wei = await device("wei"), lin = await device("lin");
  assert.equal(address((await move(wei, "")).to), `${PAGE}?em=none`);
  assert.equal((await stored("wei")).pendingEmail, null);
  assert.deepEqual(mails, []);
  const says = await words(wei, { em: "none" });
  assert.match(says, /你的账号还没有密码。请先设置密码，再修改登录邮箱。/);
  assert.match(says, /请联系公司管理员，邀请你的新邮箱加入。/);
  assert.doesNotMatch(says, /发送确认邮件/);
  assert.equal(address((await move(lin, "not-it")).to), `${PAGE}?em=wrong`);
  assert.equal(address((await move(lin, OLD)).to), `${PAGE}?em=sent`);
  await confirm("POST", tokenIn(mails[0]));
  assert.equal((await stored("lin")).email, NEXT);
});

test("in a personal space the dialog names the address to write to, and no company admin", async () => {
  await db.update(orgs).set({ settings: { personalOf: "wei" } });
  try {
    const says = await words(await device("wei"));
    assert.match(says, /我们没有办法确认是你本人，所以不能在这里修改。请写信到 [\s\S]*mailto:hello@zolzy\.dev/);
    assert.doesNotMatch(says, /公司管理员|\{contact\}/);
  } finally { await db.update(orgs).set({ settings: {} }); }
});

test("the dialogs are in English on an English page", async () => {
  for (const personalOf of [undefined, "wei"]) {
    await db.update(orgs).set({ settings: { personalOf } });
    for (const who of ["wei", "lin"]) assert.doesNotMatch((await words(await device(who), {}, "en")).replaceAll("中文", ""), /\p{Script=Han}/u);
  }
  await db.update(orgs).set({ settings: {} });
});

test("the page that confirms an address asks an account without a password to set one first", async () => {
  const token = await waiting("wei");
  for (const [lang, says] of [["zh", /这个账号还没有密码，要先设置密码才能修改登录邮箱。/], ["en", /This account has no password yet, and it needs one before the email can be changed\./]] as const) for (const method of ["GET", "POST"] as const) {
    const { status, html } = await confirm(method, token, lang);
    assert.equal(status, 409);
    assert.match(html, says);
    assert.doesNotMatch(html, /<button\b/);
  }
  assert.equal((await stored("wei")).email, WEI);
  assert.doesNotMatch(await words(await device("wei")), /取消修改/);
  assert.deepEqual(mails, []);
});

const SETS: [how: string, who: "lin" | "wei", run: () => Promise<unknown>][] = [
  ["a first password", "wei", async () => { await ask(await device("wei")); await save(mails[0]); }],
  ["a password set by a mail's link", "lin", async () => { await on("", () => login.sendReset(null, form({ email: LIN }))); await save(mails[0]); }],
  ["a password changed on the account page", "lin", async () => change(await device("lin"))],
];
for (const [how, who, run] of SETS) test(`${how} ends a change of address that waits`, async () => {
  const token = await waiting(who), was = await stored(who);
  await run();
  assert.equal((await confirm("POST", token)).status, 404);
  const { email, pendingEmail, pendingEmailHash, passwordHash } = await stored(who);
  assert.deepEqual([email, pendingEmail, pendingEmailHash], [was.email, null, null]);
  assert.ok(passwordHash && passwordHash !== was.passwordHash);
});

test("the dialog lists the access tokens of every space, with its name, and nothing when there are none", async () => {
  const lin = await device("lin");
  assert.doesNotMatch(await words(lin), /还有效的访问令牌/);
  await connect("lin");
  await db.insert(apiTokens).values({ orgId: "one", userId: "lin", name: "revoked", prefix: "wd_c", hash: "c", revokedAt: new Date() });
  const { value } = await on(lin, () => accountPage({ searchParams: Promise.resolve({}) }));
  const lists = JSON.stringify(value, (k, v) => (k === "_owner" || k === "type" || typeof v === "bigint" ? undefined : v));
  for (const [name, space] of [["laptop-one", "Kaiyue"], ["laptop-two", "Borealis"]]) assert.match(lists, new RegExp(`"name":"${name}","space":"${space}","used":"还没有用过"`));
  assert.doesNotMatch(lists, /"name":"revoked"/);
});

test("access tokens stay with a new password, and go with it when the box is ticked and the password was right", async () => {
  await connect("lin");
  const lin = await device("lin");
  assert.equal(address((await change(lin, { current: "not-it", revoke: "on" })).to), `${PAGE}?pw=wrong`);
  assert.equal(await connected(), 2);
  const { session } = await change(lin);
  assert.equal(await connected(), 2);
  const last = await change(session, { current: NEW, password: "third-password", confirm: "third-password", revoke: "on" });
  assert.equal(address(last.to), `${PAGE}?saved=password`);
  assert.equal(await connected(), 0);
  assert.equal(await whoIs(last.session), "lin");
});

test("the password and the tokens change together or not at all", async () => {
  await connect("lin");
  await db.execute(sql`create function refuse() returns trigger language plpgsql as 'begin raise exception ''refused''; end'`);
  await db.execute(sql`create trigger refuse before update on api_tokens for each row execute function refuse()`);
  try { await assert.rejects(change(await device("lin"), { revoke: "on" })); } finally { await db.execute(sql`drop function refuse cascade`); }
  assert.equal((await stored("lin")).passwordHash, oldHash);
  assert.equal(await connected(), 2);
});

test("signing up with the address of an account that has no password points to the mail", async () => {
  const { value } = await on("", () => login.register(null, form({ email: WEI, name: "", password: NEW, confirm: NEW })));
  assert.equal(value!.error, "这个邮箱已有账号，但还没有密码。请到登录页点「忘记密码？」，用邮件里的链接设置。");
  assert.ok(DICT[value!.error]);
  assert.equal((await stored("wei")).passwordHash, null);
});
