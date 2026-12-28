// The link in the mail to a new sign-in address: opening it, as a mail scanner does, only shows what it would change; the
// button changes it. The route runs against a real database, for someone who is not signed in; nothing is sent.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { newEmailChange } from "./account";
import { db } from "./db";
import { users } from "./db/schema";

process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
delete process.env.RESEND_BASE_URL;
const ADDRESS = "http://localhost:3000/api/account/confirm-email";

let route: typeof import("../app/api/account/confirm-email/route");
before(async () => { await migrated(); route = await import("../app/api/account/confirm-email/route"); });

const mails: { to: string; html: string }[] = [];
let token: string;
beforeEach(async () => {
  mails.length = 0;
  mock.restoreAll();
  mock.method(globalThis, "fetch", async (_: unknown, init?: RequestInit) => { mails.push(JSON.parse(String(init?.body))); return Response.json({ id: "1" }); });
  await db.delete(users);
  const change = newEmailChange(new Date());
  token = change.token;
  await db.insert(users).values({ id: "u", email: "old@example.com", passwordHash: "set", pendingEmail: "new@example.com", pendingEmailHash: change.hash, pendingEmailExpires: change.expiresAt });
});

const account = async () => (await db.select().from(users).where(eq(users.id, "u")))[0];
const asked = async (request: NextRequest, method: "GET" | "POST", lang: "en" | "zh") => {
  const { value } = await actAs("nobody", async () => route[method](request), { cookies: { lang } });
  const html = await value!.text();
  if (lang === "en") assert.doesNotMatch(html, /[一-鿿]/);
  return { status: value!.status, headers: value!.headers, html };
};
const open = (t = token, lang: "en" | "zh" = "zh") => asked(new NextRequest(`${ADDRESS}?token=${encodeURIComponent(t)}`), "GET", lang);
const press = (t = token, lang: "en" | "zh" = "zh") => asked(new NextRequest(ADDRESS, { method: "POST", body: form({ token: t }) }), "POST", lang);
const BUTTON = /<button\b/;

test("opening the link, however often, only shows what it would change", async () => {
  const before = await account();
  for (const [lang, words] of [["zh", /把登录邮箱改成/], ["en", /Change the sign-in email to/]] as const) {
    const { status, html } = await open(token, lang);
    assert.equal(status, 200);
    assert.match(html, words);
    assert.match(html, /new@example\.com/);
    assert.match(html, BUTTON);
    assert.doesNotMatch(html, /old@example\.com/);
  }
  assert.deepEqual(await account(), before);
  assert.deepEqual(mails, []);
});

test("the button the page shows changes the address, and the old one is told", async () => {
  const { html } = await open();
  assert.match(html, /<form method="post" action="\/api\/account\/confirm-email">/);
  const { status, html: done } = await press(html.match(/name="token" value="([^"]+)"/)![1]);
  assert.equal(status, 200);
  assert.match(done, /登录邮箱已修改/);
  const u = await account();
  assert.equal(u.email, "new@example.com");
  assert.equal(u.pendingEmail, null);
  assert.equal(u.emailVerified, null, "the first sign-in link to the new address is what confirms it (signup-proof.test.ts)");
  assert.deepEqual(mails.map((m) => m.to), ["old@example.com"]);
});

test("pressing again, or opening the link again, says the address is changed already, and tells the old one once", async () => {
  const pressed = () => route.POST(new NextRequest(ADDRESS, { method: "POST", body: form({ token }) }));
  await actAs("nobody", () => Promise.all([pressed(), pressed()])); // in one request scope, so that both look before either writes
  for (const [lang, words] of [["zh", /登录邮箱已修改/], ["en", /Sign-in email changed/]] as const) for (const again of [press, open]) {
    const { status, html } = await again(token, lang);
    assert.equal(status, 200);
    assert.match(html, words);
    assert.doesNotMatch(html, BUTTON);
  }
  assert.equal(mails.length, 1);
});

for (const [name, spoil, status, zh, en] of [
  ["is too old", () => db.update(users).set({ pendingEmailExpires: new Date(Date.now() - 1) }), 410, /确认链接已过期/, /confirmation link has expired/],
  ["is for an address another account took", () => db.insert(users).values({ id: "other", email: "new@example.com" }), 409, /已经被另一个账号使用/, /Another account already uses/],
  ["was called off", () => db.update(users).set({ pendingEmail: null, pendingEmailHash: null, pendingEmailExpires: null }), 404, /链接已经失效/, /link no longer works/],
] as const) test(`a link that ${name} says so and changes nothing`, async () => {
  await spoil();
  const before = await account();
  for (const [lang, words] of [["zh", zh], ["en", en]] as const) {
    const page = await open(token, lang);
    assert.equal(page.status, status);
    assert.match(page.html, words);
    assert.doesNotMatch(page.html, BUTTON);
  }
  assert.deepEqual(await account(), before);
  const pressed = await press();
  assert.equal(pressed.status, status);
  assert.match(pressed.html, zh);
  assert.equal((await account()).email, "old@example.com");
  assert.deepEqual(mails, []);
});

test("an address another account takes between the check and the change is said to be taken, and nothing changes", async () => {
  const before = await account(), update = db.update.bind(db);
  let other: Promise<unknown> | undefined;
  mock.method(db, "update", (table: typeof users) => { other = db.insert(users).values({ id: "other", email: "new@example.com" }).execute(); return update(table); });
  const { status, html } = await press();
  await other;
  assert.equal(status, 409);
  assert.match(html, /已经被另一个账号使用/);
  assert.deepEqual(await account(), before);
  assert.equal((await db.select().from(users).where(eq(users.email, "new@example.com")))[0].id, "other");
  assert.deepEqual(mails, []);
});

test("any other database error is not taken for that", async () => {
  const before = await account();
  for (const using of ["errcode = 'unique_violation', constraint = 'users_pending_email_hash_unique'", "errcode = 'lock_not_available'"]) {
    await db.execute(sql.raw(`create or replace function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused' using ${using}; end $$`));
    await db.execute(sql`create trigger refuse before update on users for each row execute function refuse()`);
    try { await assert.rejects(press(), using); } finally { await db.execute(sql`drop trigger refuse on users`); }
  }
  assert.deepEqual(await account(), before);
  assert.deepEqual(mails, []);
});

test("a link without its token, and a form without one, say it does not work", async () => {
  for (const { status, html } of [await open(""), await open("<script>"), await press(""), await asked(new NextRequest(ADDRESS, { method: "POST" }), "POST", "zh")]) {
    assert.equal(status, 404);
    assert.match(html, /链接已经失效/);
    assert.doesNotMatch(html, /<script/);
  }
});

test("the page stays out of search and caches, and sends its address nowhere", async () => {
  for (const { headers, html } of [await open(), await press()]) {
    assert.match(headers.get("cache-control")!, /no-store/);
    assert.match(headers.get("x-robots-tag")!, /noindex/);
    assert.equal(headers.get("referrer-policy"), "no-referrer");
    assert.match(headers.get("content-security-policy")!, /default-src 'none'/);
    assert.doesNotMatch(html, /https?:\/\/(?!localhost:3000\/)|<(link|img|script)\b|url\(|@import/);
  }
});

test("an address with markup in it is shown as text", async () => {
  await db.update(users).set({ pendingEmail: "<b>x</b>@example.com" });
  const { html } = await open();
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;@example\.com/);
  assert.doesNotMatch(html, /<b>x/);
});
