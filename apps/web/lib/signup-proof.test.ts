// An account made with an address that nobody confirmed, and the first link from that mailbox. The site's own actions, its pages
// and Auth.js run against a real database; a device is the session cookie its browser holds.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { and, eq, isNull } from "drizzle-orm";
import { NextRequest } from "next/server";
import { hashEmailToken, newEmailChange } from "./account";
import { membershipForToken } from "./api-auth";
import { hashToken } from "./api-tokens";
import { db } from "./db";
import { apiTokens, members, orgs, rateLimits, users, verificationTokens } from "./db/schema";
import { hashUserPassword } from "./password";

const SITE = "http://localhost:3000", EMAIL = "lin@example.com", OLD = "old-password", NEW = "new-password", OFFER = "/slides/offer?tab=2";
process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = SITE;

let account: typeof import("../app/(admin)/settings/account/actions");
let tokens: typeof import("../app/(admin)/settings/token-actions");
let login: typeof import("../app/(auth)/login/actions");
let LoginPage: typeof import("../app/(auth)/login/page").default;
let confirmEmail: typeof import("../app/api/account/confirm-email/route");
let firstLink: typeof import("../app/api/account/first-link/route");
let auth: typeof import("../app/api/auth/[...nextauth]/route");
let tenant: typeof import("./tenant");
let oldHash: string, mails: { text: string }[] = [], mailFails = false;
before(async () => {
  await migrated();
  [account, tokens, login, { default: LoginPage }, confirmEmail, firstLink, auth, tenant] = await Promise.all([
    import("../app/(admin)/settings/account/actions"), import("../app/(admin)/settings/token-actions"), import("../app/(auth)/login/actions"), import("../app/(auth)/login/page"),
    import("../app/api/account/confirm-email/route"), import("../app/api/account/first-link/route"), import("../app/api/auth/[...nextauth]/route"), import("./tenant"),
  ]);
  oldHash = await hashUserPassword(OLD);
  await db.insert(orgs).values(["a", "b"].map((id) => ({ id, name: id, slug: id })));
});
beforeEach(async () => {
  mock.restoreAll(); mails = []; mailFails = false;
  mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    mails.push(JSON.parse(String(init.body)));
    return mailFails ? Response.json({ statusCode: 500, name: "application_error", message: "no" }, { status: 500 }) : Response.json({ id: "1" });
  });
  await db.delete(users); await db.delete(rateLimits); await db.delete(verificationTokens);
});

const on = <T>(session: string, run: () => Promise<T>) => actAs("", run, { session, cookies: { lang: "zh" } });
const whoIs = async (session: string) => (await on(session, () => tenant.currentUser())).value?.id ?? null;
const address = (to?: URL) => (to ? to.pathname + to.search : undefined);
const stored = async (id = "lin") => (await db.select().from(users).where(eq(users.id, id)))[0];
const withPassword = async (password: string, email = EMAIL) => {
  const { to, session } = await on("", () => login.passwordLogin(null, form({ email, password })));
  return to ? session : null;
};
/** Asks for a sign-in mail. The address of the link in it. */
async function mailed(email = EMAIL, next = OFFER) {
  const { to } = await on("", () => login.sendLink(null, form({ email, next })));
  assert.equal(address(to), "/login?sent=1");
  return new URL(/http\S+/.exec(mails.at(-1)!.text)![0]);
}
type Opened = { status: number; to: string | null; html: string; headers: Headers; session: string };
const answer = async ({ value, session }: { value?: Response; session: string }): Promise<Opened> => {
  const cookie = value!.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("authjs.session-token="))?.split("=")[1];
  return { status: value!.status, to: value!.headers.get("location")?.replace(SITE, "") ?? null, html: await value!.text(), headers: value!.headers, session: cookie ?? session };
};
/** Opens the link, as a person or a mail scanner does. */
const opens = async (link: URL, method: "GET" | "POST" = "GET", lang = "zh") => answer(await actAs("", async () => (method === "GET" ? auth.GET : auth.POST)(new NextRequest(link, { method })) as Promise<Response>, { session: "", cookies: { lang } }));
/** Presses the button of the page with what is in its form. */
async function saves(page: { html: string }, password = NEW, confirm = password) {
  const hidden = Object.fromEntries([...page.html.matchAll(/name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1], m[2].replaceAll("&amp;", "&")]));
  return answer(await on("", () => firstLink.POST(new NextRequest(`${SITE}/api/account/first-link`, { method: "POST", body: form({ ...hidden, password, confirm }) }))));
}
const EXPIRED = "/login?mode=link&error=1&next=%2Fslides%2Foffer%3Ftab%3D2";
/** Someone with a password and two companies, each with a connection for Claude. */
async function person(more: Partial<typeof users.$inferInsert> = {}) {
  await db.insert(users).values({ id: "lin", email: EMAIL, name: "Lin", passwordHash: oldHash, ...more });
  await db.insert(members).values(["a", "b"].map((orgId) => ({ orgId, userId: "lin", role: "admin" as const })));
  await db.insert(apiTokens).values(["a", "b"].map((orgId) => ({ userId: "lin", orgId, name: orgId, prefix: "wd", hash: hashToken(`wd_${orgId}`) })));
}
const connections = async () => (await Promise.all(["a", "b"].map((o) => membershipForToken(`Bearer wd_${o}`)))).filter(Boolean).length;
type Node = { type?: { name?: string }; props?: Record<string, unknown> & { children?: unknown } };
const nodes = (node: unknown): Node[] => (Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === "object" ? [node as Node, ...nodes((node as Node).props?.children)] : []);
/** The form on the sign-in page. */
const shownForm = (page: unknown) => { const n = nodes(page).find((x) => x.props && "next" in x.props)!; return { form: n.type!.name, next: n.props!.next, notice: n.props!.notice }; };
const setPasswordFrom = (current: string) => account.setPassword(form({ current, password: "third-password", confirm: "third-password" }));
/** What the account is made of, for telling whether anything changed. */
const everything = async () => [await stored(), await connections(), (await db.select().from(verificationTokens)).length];

test("asking for the mail changes nothing", async () => {
  await person();
  const before = await stored();
  await mailed();
  assert.deepEqual(await stored(), before);
  assert.equal(await connections(), 2);
  assert.ok(await withPassword(OLD));
});

test("opening the link changes nothing either, however often and whoever does it, and signs nobody in", async () => {
  await person();
  const device = (await withPassword(OLD))!, link = await mailed(), before = await everything();
  for (const method of ["GET", "GET", "POST"] as const) {
    const { session, status, to } = await opens(link, method);
    assert.equal(session, "");
    if (method === "GET") assert.equal(status, 200); else assert.match(to!, /^\/login\?error=1/);
    assert.deepEqual(await everything(), before);
  }
  assert.equal(await whoIs(device), "lin");
  assert.ok(await withPassword(OLD));
  assert.equal((await saves(await opens(link))).to, OFFER, "and the link still works");
});

test("the page says why, keeps its address to itself and loads nothing", async () => {
  await person();
  const { html, headers } = await opens(await mailed());
  assert.ok(html.includes("<h1>设新密码</h1>") && html.includes("保存后，以前的密码作废，别的设备都要重新登录，访问令牌也会撤销。") && html.includes("保存并继续"), html);
  assert.match(headers.get("cache-control")!, /no-store/);
  assert.equal(headers.get("referrer-policy"), "no-referrer");
  assert.match(headers.get("content-security-policy")!, /default-src 'none'/);
  assert.doesNotMatch(html, /<script|<img|<link|src=|url\(/);
  const en = await opens(await mailed(), "GET", "en");
  assert.ok(en.html.includes("Set a new password") && en.html.includes("Once you save, the earlier password stops working") && en.html.includes("Save and continue"), en.html);
});

test("saving does it all at once: the earlier password, every other sign-in, every connection and an address change that waits are over", async () => {
  const change = newEmailChange(new Date());
  await person({ pendingEmail: "elsewhere@example.com", pendingEmailHash: change.hash, pendingEmailExpires: change.expiresAt });
  const before = (await withPassword(OLD))!, link = await mailed();
  const { to, status, session } = await saves(await opens(link));
  assert.deepEqual([to, status], [OFFER, 303]);
  assert.equal(await whoIs(session), "lin");
  assert.equal(await whoIs(before), null);
  assert.equal(await withPassword(OLD), null);
  assert.ok(await withPassword(NEW));
  assert.equal(await connections(), 0);
  await on("", () => confirmEmail.POST(new NextRequest(`${SITE}/api/account/confirm-email`, { method: "POST", body: form({ token: change.token }) })));
  assert.equal((await stored()).email, EMAIL);
  const u = await stored();
  assert.ok(u.emailVerified);
  assert.equal(u.sessionVersion, 1);
});

test("a password that will not do is told so, changes nothing, and the page can be used again", async () => {
  await person();
  const page = await opens(await mailed()), before = await everything();
  for (const [password, confirm, says] of [["short", "short", "密码至少 8 位。"], [NEW, "another-one", "两次输入的密码不一致。"]]) {
    const again = await saves(page, password, confirm);
    assert.equal(again.status, 400);
    assert.ok(again.html.includes(says), again.html);
    assert.doesNotMatch(again.html, /another-one|short"/);
    assert.deepEqual(await everything(), before);
  }
  assert.equal((await saves(await saves(page, "short"))).to, OFFER);
});

test("a link that is used or over leads to where a new one can be asked for, in words", async () => {
  await person();
  const link = await mailed(), page = await opens(link);
  await db.update(verificationTokens).set({ expires: new Date(Date.now() - 1000) });
  assert.match((await opens(link)).to!, /^\/login\?error=1/);
  const late = await saves(page);
  assert.equal(late.to, EXPIRED);
  assert.equal((await stored()).passwordHash, oldHash);
  const { value } = await on("", () => LoginPage({ searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(late.to!.split("?")[1]))) }));
  assert.deepEqual(shownForm(value), { form: "LinkForm", next: OFFER, notice: "登录链接无效或已过期，请重新发送。" });
  const used = await mailed(), fresh = await opens(used);
  await saves(fresh);
  assert.match((await opens(used)).to!, /^\/login\?error=1/);
  assert.equal((await saves(fresh, "third-password")).to, EXPIRED, "used");
  assert.ok(await withPassword(NEW));
  assert.equal(await withPassword("third-password"), null);
});

test("pressed twice at once it is saved once, and both presses end inside", async () => {
  await person();
  const page = await opens(await mailed()), both = await Promise.all([saves(page), saves(page)]);
  assert.deepEqual(both.map((b) => b.to), [OFFER, OFFER]);
  for (const b of both) assert.equal(await whoIs(b.session), "lin");
  assert.equal((await stored()).sessionVersion, 1);
});

test("too many wrong passwords a moment ago do not hold up the new one", async () => {
  await person();
  for (let i = 0; i < 11; i++) assert.equal(await withPassword("no"), null);
  const { to, session } = await saves(await opens(await mailed()));
  assert.equal(to, OFFER);
  assert.equal(await whoIs(session), "lin");
});

test("from an invitation it leads back to the invitation, and never to another site", async () => {
  await person();
  const invitation = "/onboarding?invite=abc";
  assert.equal((await saves(await opens(await mailed(EMAIL, invitation)))).to, invitation);
  await db.update(users).set({ emailVerified: null });
  const link = await mailed();
  link.searchParams.set("callbackUrl", "https://elsewhere.example/x?y=1");
  assert.equal((await saves(await opens(link))).to, "/x?y=1");
});

test("the next link signs in as ever, and leaves the password, the sign-ins and the connections alone", async () => {
  await person();
  const { session } = await saves(await opens(await mailed()));
  assert.ok((await on(session, () => tokens.createApiToken("a", "laptop"))).value?.ok);
  const second = await opens(await mailed());
  assert.equal(second.to, OFFER);
  for (const s of [session, second.session, (await withPassword(NEW))!]) assert.equal(await whoIs(s), "lin");
  assert.equal((await db.select().from(apiTokens).where(isNull(apiTokens.revokedAt))).length, 1);
});

test("whose address was confirmed, who has no password, and who is new goes straight in", async () => {
  await person({ emailVerified: new Date(1) });
  const before = (await withPassword(OLD))!, { session, to } = await opens(await mailed());
  assert.equal(to, OFFER);
  for (const s of [before, session]) assert.equal(await whoIs(s), "lin");
  assert.equal(await connections(), 2);
  // also after changing the address, which leaves it unconfirmed
  await db.insert(users).values({ id: "wei", email: "old@example.com", emailVerified: new Date(1), pendingEmail: "wei@example.com", pendingEmailHash: hashEmailToken("w"), pendingEmailExpires: new Date(Date.now() + 60_000) });
  await on("", () => confirmEmail.POST(new NextRequest(`${SITE}/api/account/confirm-email`, { method: "POST", body: form({ token: "w" }) })));
  assert.equal(await whoIs((await opens(await mailed("wei@example.com"))).session), "wei");
  assert.equal((await stored("wei")).passwordHash, null);
  assert.ok(await whoIs((await opens(await mailed("fresh@example.com"))).session));
});

test("where no mail can be sent, registering and signing in with a password go on as they were", async () => {
  mailFails = true;
  const { to, session } = await on("", () => login.register(null, form({ email: "new@example.com", name: "", password: OLD, confirm: OLD })));
  assert.equal(address(to), "/home");
  assert.ok(await whoIs(session));
  assert.ok(await withPassword(OLD, "new@example.com"));
});

test("the button that confirms a new address does not vouch for the password, also when the earlier address was confirmed", async () => {
  await person({ email: "stranger@example.com", emailVerified: new Date(1), pendingEmail: EMAIL, pendingEmailHash: hashEmailToken("t"), pendingEmailExpires: new Date(Date.now() + 60_000) });
  await on("", () => confirmEmail.POST(new NextRequest(`${SITE}/api/account/confirm-email`, { method: "POST", body: form({ token: "t" }) })));
  const u = await stored();
  assert.deepEqual([u.email, u.emailVerified], [EMAIL, null]);
  assert.ok(await withPassword(OLD));
  await saves(await opens(await mailed()));
  assert.equal(await withPassword(OLD), null);
});

test("what was asked for before the save and arrives after it does not count", async () => {
  await person();
  /** Runs an action of the earlier device; the save happens right after its first look at the table. */
  const late = async (table: unknown, run: () => Promise<unknown>) => {
    await db.update(users).set({ passwordHash: oldHash, emailVerified: null });
    const device = (await withPassword(OLD))!, page = await opens(await mailed());
    const real = db.select.bind(db);
    let saved = 0;
    const watch = mock.method(db, "select", ((fields?: Record<string, unknown>) => {
      const query = real(fields as never) as unknown as Record<string, unknown>;
      // the account's password alone, or the list of its tokens: what these actions look at last before they write
      if (!fields || saved || !("passwordHash" in fields || table === apiTokens && Object.keys(fields).join() === "id")) return query;
      const wrap = (q: Record<string, unknown>): unknown => new Proxy(q, { get: (t, k) => (k === "then"
        ? (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => (t as unknown as Promise<unknown>).then(async (rows) => { if (!saved++) await saves(page); return rows; }).then(ok, no)
        : typeof t[k as string] === "function" ? (...a: unknown[]) => { const next = (t[k as string] as (...a: unknown[]) => unknown)(...a); return next && typeof next === "object" ? wrap(next as Record<string, unknown>) : next; } : t[k as string]) });
      return wrap(query);
    }) as never);
    await on(device, run);
    watch.mock.restore();
    assert.equal(saved > 0, true, "the save came in between");
    assert.ok(await withPassword(NEW), "the new password stands");
  };
  await late(users, () => setPasswordFrom(OLD));
  assert.equal(await withPassword("third-password"), null, "a new password");
  await late(users, () => account.requestEmailChange(form({ current: OLD, email: "elsewhere@example.com" })));
  assert.equal((await stored()).pendingEmail, null, "a new address");
  await late(apiTokens, () => tokens.createApiToken("a", "late"));
  assert.equal((await db.select().from(apiTokens).where(and(eq(apiTokens.userId, "lin"), isNull(apiTokens.revokedAt)))).length, 0, "a connection");
});

test("a token asked for when the sign-in has ended leads to the sign-in page", async () => {
  await person();
  const device = (await withPassword(OLD))!, real = db.select.bind(db);
  /** Makes a token; the sign-in ends right before its `end`th look at who is signed in. */
  const make = async (end: number) => {
    let looks = 0;
    const watch = mock.method(db, "select", ((fields?: never) => {
      const query = real(fields as never) as unknown as { from: (table: unknown) => unknown }, from = query.from.bind(query);
      if (!fields) query.from = (table) => {
        if (table === users && ++looks === end) void db.update(users).set({ sessionVersion: 99 }).execute();
        return from(table);
      };
      return query;
    }) as never);
    try { return { looks: () => looks, ...await on(device, () => tokens.createApiToken("a", "laptop")) }; } finally { watch.mock.restore(); }
  };
  const whole = await make(0);
  assert.ok(whole.value?.ok);
  assert.equal(address((await make(whole.looks())).to), "/login?next=%2Fsettings%2Faccount");
  assert.equal((await db.select().from(apiTokens).where(eq(apiTokens.name, "laptop"))).length, 1, "only the first was made");
});
