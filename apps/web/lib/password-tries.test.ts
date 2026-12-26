// Wrong passwords, and what happens after too many. The site's own forms, pages and routes, and the sign-in library's own
// address, run against a real database.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { format } from "node:util";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { hashPassword } from "./crypto";
import { db } from "./db";
import { decks, members, orgs, publications, rateLimits, users } from "./db/schema";
import { hashUserPassword } from "./password";
import { tryPassword } from "./password-tries";
import { createPageVersion } from "./publish";

process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
const SITE = "http://localhost:3000", RIGHT = "right-1234", OFFICE = "203.0.113.7", HOME = "198.51.100.4";
const WAIT = /^密码输错次数太多。请等 (\d+) 分钟再试，也可以改用邮件链接登录。$/, WRONG = "邮箱或密码不正确。";

let login: typeof import("../app/(auth)/login/actions");
let account: typeof import("../app/(admin)/settings/account/actions");
let Account: typeof import("../app/(admin)/settings/account/page").default;
let link: typeof import("../app/p/[slug]/route");
let auth: typeof import("./auth");
let logged: string[] = [];
before(async () => {
  await migrated();
  [login, account, { default: Account }, link, auth] = await Promise.all([import("../app/(auth)/login/actions"), import("../app/(admin)/settings/account/actions"), import("../app/(admin)/settings/account/page"), import("../app/p/[slug]/route"), import("./auth")]);
  const passwordHash = await hashUserPassword(RIGHT);
  await db.insert(users).values(["lin", "wei"].map((id) => ({ id, email: `${id}@example.com`, passwordHash })));
  await db.insert(orgs).values({ id: "a", name: "Kaiyue", slug: "a" });
  await db.insert(members).values(["lin", "wei"].map((userId) => ({ orgId: "a", userId, role: "admin" as const })));
  for (const slug of ["offer", "other"]) {
    const [deck] = await db.insert(decks).values({ id: slug, orgId: "a", ownerId: "lin", kind: "page", title: slug, lang: "en", markdown: "" }).returning();
    const version = await createPageVersion(deck, "<!DOCTYPE html><html><head><title>x</title></head><body>x</body></html>", "lin", "", null);
    await db.insert(publications).values({ deckId: deck.id, orgId: "a", slug, versionId: version.versionId, version: 1, passwordHash: await hashPassword(RIGHT) });
  }
});
beforeEach(async () => {
  mock.restoreAll(); logged = [];
  for (const k of ["error", "warn", "log", "info"] as const) mock.method(console, k, (...a: unknown[]) => { logged.push(format(...a)); });
  await db.delete(rateLimits);
});

type Says = { error: string } | null | undefined;
/** Uses the sign-in form. True when that signed in, else what the form says. */
async function signsIn(email: string, password: string, from: string | Record<string, string> = OFFICE, lang = "zh") {
  const { value, to } = await actAs("", () => login.passwordLogin(null, form({ email, password })), { session: "", headers: typeof from === "string" ? { "x-forwarded-for": from } : from, cookies: { lang } });
  return to ? true : (value as Says)!.error;
}
const inTurn = async <T,>(times: number, run: () => Promise<T>) => { const out: T[] = []; for (let i = 0; i < times; i++) out.push(await run()); return out; };
const later = (minutes: number) => db.update(rateLimits).set({ windowStart: sql`${rateLimits.windowStart} - ${minutes} * interval '1 minute'` });
/** Types a password on a link's page and opens the page that follows. */
async function opens(slug: string, password: string, from = OFFICE) {
  const ctx = { params: Promise.resolve({ slug }) }, headers = { "x-forwarded-for": from };
  const sent = await link.POST(new NextRequest(`${SITE}/p/${slug}`, { method: "POST", headers, body: form({ kind: "password", password }) }), ctx);
  const cookie = sent.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("wd_g_")) ?? null;
  return { cookie, ...(await reads(slug, cookie, from, new URL(sent.headers.get("location")!).search)) };
}
async function reads(slug: string, cookie: string | null, from = OFFICE, query = "") {
  const [name, value] = cookie?.split("=") ?? [];
  const { value: page } = await actAs("", () => link.GET(new NextRequest(`${SITE}/p/${slug}${query}`, { headers: { "x-forwarded-for": from } }), { params: Promise.resolve({ slug }) }), { session: "", cookies: name ? { [name]: value } : {} });
  return { status: page!.status, html: await page!.text() };
}

test("the tenth wrong password is told so, and the eleventh try waits, also with the right one", async () => {
  assert.deepEqual(await inTurn(10, () => signsIn("lin@example.com", "no")), Array(10).fill(WRONG));
  assert.match(String(await signsIn("lin@example.com", "no")), WAIT);
  assert.equal(WAIT.exec(String(await signsIn(" LIN@example.com", RIGHT)))?.[1], "15");
});

test("the right one does not count, and does not wipe out the wrong ones before it", async () => {
  await inTurn(9, () => signsIn("lin@example.com", "no"));
  assert.deepEqual(await inTurn(12, () => signsIn("lin@example.com", RIGHT)), Array(12).fill(true));
  assert.equal(await signsIn("lin@example.com", "no"), WRONG);
  assert.match(String(await signsIn("lin@example.com", RIGHT)), WAIT);
});

test("someone else in the same office signs in, and so does the same person elsewhere", async () => {
  await inTurn(11, () => signsIn("lin@example.com", "no"));
  assert.equal(await signsIn("wei@example.com", RIGHT), true);
  assert.equal(await signsIn("lin@example.com", RIGHT, HOME), true);
});

test("visitors who come through our own proxy do not wait for each other", async () => {
  process.env.PROXY_SECRET = "made-up-for-this-test";
  try {
    const through = (visitor: string) => ({ "x-forwarded-for": "192.0.2.1", "x-allpage-proxy": "made-up-for-this-test", "x-allpage-visitor": visitor });
    await inTurn(10, () => signsIn("lin@example.com", "no", through(OFFICE)));
    assert.match(String(await signsIn("lin@example.com", RIGHT, through(OFFICE))), WAIT);
    assert.equal(await signsIn("lin@example.com", RIGHT, through(HOME)), true);
  } finally { delete process.env.PROXY_SECRET; }
});

test("one IPv6 network counts as one, however many addresses it has", async () => {
  let i = 0;
  await inTurn(10, () => signsIn("lin@example.com", "no", `2001:db8:0:7::${++i}`));
  assert.match(String(await signsIn("lin@example.com", RIGHT, "2001:0db8:0000:0007:ab::1")), WAIT);
  assert.equal(await signsIn("lin@example.com", RIGHT, "2001:db8:0:8::1"), true);
  await inTurn(10, () => signsIn("wei@example.com", "no", `::ffff:${OFFICE}`));
  assert.match(String(await signsIn("wei@example.com", RIGHT, OFFICE)), WAIT);
});

test("the wait counts down in whole minutes, and is over after fifteen", async () => {
  await inTurn(10, () => signsIn("lin@example.com", "no"));
  await later(5);
  assert.equal(WAIT.exec(String(await signsIn("lin@example.com", RIGHT)))?.[1], "10");
  await later(9.5);
  assert.equal(WAIT.exec(String(await signsIn("lin@example.com", RIGHT)))?.[1], "1");
  assert.equal(await signsIn("lin@example.com", RIGHT, OFFICE, "en"), "Too many wrong passwords. Wait 1 minute and try again, or sign in with an email link.");
  await later(1);
  assert.equal(await signsIn("lin@example.com", RIGHT), true);
});

test("an address without an account waits the same way, and registering it is not held up by that", async () => {
  assert.deepEqual(await inTurn(10, () => signsIn("new@example.com", "no")), Array(10).fill(WRONG));
  assert.match(String(await signsIn("new@example.com", "no")), WAIT);
  const { to } = await actAs("", () => login.register(null, form({ email: "new@example.com", name: "", password: RIGHT, confirm: RIGHT })), { session: "", headers: { "x-forwarded-for": OFFICE } });
  assert.equal(to?.pathname, "/home");
});

test("without a mail service the form does not offer a mail link", async () => {
  await inTurn(10, () => signsIn("lin@example.com", "no"));
  delete process.env.RESEND_API_KEY;
  try {
    assert.equal(await signsIn("lin@example.com", "no"), "密码输错次数太多。请等 15 分钟再试。");
    assert.equal(await signsIn("lin@example.com", "no", OFFICE, "en"), "Too many wrong passwords. Wait 15 minutes and try again.");
  } finally { process.env.RESEND_API_KEY = "fake"; }
});

test("the sign-in library's own address counts as the form does", async () => {
  const { GET, POST } = auth.handlers;
  const csrf = await GET(new NextRequest(`${SITE}/api/auth/csrf`)), { csrfToken } = await csrf.json() as { csrfToken: string };
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const direct = async (password: string) => (await POST(new NextRequest(`${SITE}/api/auth/callback/password`, {
    method: "POST", headers: { cookie, "x-forwarded-for": OFFICE, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ email: "lin@example.com", password, csrfToken }),
  }))).headers.getSetCookie().some((c) => c.includes("session-token=ey"));
  assert.equal(await direct(RIGHT), true);
  await inTurn(10, () => direct("no"));
  assert.equal(await direct(RIGHT), false);
  assert.match(String(await signsIn("lin@example.com", RIGHT)), WAIT);
});

test("the current password on the account page counts together with the sign-in form", async () => {
  const at = { headers: { "x-forwarded-for": OFFICE }, cookies: { lang: "zh" } };
  const change = async (current: string) => (await actAs("lin", () => account.setPassword(form({ current, password: RIGHT, confirm: RIGHT })), at)).to!.search;
  const move = async (current: string) => (await actAs("lin", () => account.requestEmailChange(form({ current, email: "not an address" })), at)).to!.search;
  assert.equal(await move(RIGHT), "?em=invalid");
  await inTurn(5, () => signsIn("lin@example.com", "no"));
  assert.deepEqual([await change("no"), await move("no"), await change("no"), await move("no"), await change("no")], ["?pw=wrong", "?em=wrong", "?pw=wrong", "?em=wrong", "?pw=wrong"]);
  assert.deepEqual([await change(RIGHT), await move(RIGHT)], ["?pw=wait", "?em=wait"]);
  for (const query of [{ pw: "wait" }, { em: "wait" }] as Record<string, string>[]) {
    const { value } = await actAs("lin", () => Account({ searchParams: Promise.resolve(query) }), at);
    assert.ok(JSON.stringify(value, (k, v) => (k === "_owner" || k === "type" || typeof v === "bigint" ? undefined : v)).includes("密码输错次数太多。请等 15 分钟再试。"), JSON.stringify(query));
  }
});

test("a link takes twenty wrong passwords from one network, then waits, and says whom to ask", async () => {
  const tries = await inTurn(20, () => opens("offer", "no"));
  assert.ok(tries.slice(0, 19).every((t) => t.status === 401 && t.html.includes("密码不正确") && !t.cookie));
  const { cookie, status, html } = await opens("offer", RIGHT);
  assert.deepEqual([cookie, status], [null, 429]);
  assert.ok(html.includes("密码输错次数太多。请等 15 分钟再试，或向发给你链接的人确认密码。") && html.includes("Too many wrong passwords. Wait 15 minutes and try again, or ask the person who sent you the link for the password."), html);
});

test("that wait is for that link and that network, and not for who is in already", async () => {
  const { cookie } = await opens("offer", RIGHT);
  await inTurn(21, () => opens("offer", "no"));
  assert.equal((await reads("offer", cookie)).status, 200, "in already");
  assert.equal((await opens("offer", RIGHT, HOME)).status, 200, "a customer elsewhere");
  assert.equal((await opens("other", RIGHT)).status, 200, "another link");
  assert.equal(await signsIn("lin@example.com", RIGHT), true, "and signing in");
  await later(16);
  assert.equal((await opens("offer", RIGHT)).status, 200, "afterwards");
});

test("thirty at the same moment are no more than ten", async () => {
  let asked = 0;
  const tried = await Promise.all(Array.from({ length: 30 }, () => tryPassword({ door: "account", id: "x", headers: new Headers() }, async () => { asked++; return false; })));
  assert.equal(asked, 10);
  assert.equal(tried.filter((t) => t === "wrong").length, 10);
});

test("when the count cannot be kept, the password alone decides, and the log names nobody", async () => {
  await db.execute(sql`alter table rate_limits rename to rate_limits_gone`);
  try {
    assert.equal(await signsIn("lin@example.com", RIGHT), true);
    assert.equal(await signsIn("lin@example.com", "no"), WRONG);
    assert.equal((await opens("offer", RIGHT)).status, 200);
  } finally { await db.execute(sql`alter table rate_limits_gone rename to rate_limits`); }
  const lines = logged.filter((l) => l.includes("password tries"));
  assert.ok(lines.length > 0 && lines.every((l) => l.includes('"sqlstate":"42P01"')), lines.join("\n"));
  assert.doesNotMatch(logged.join("\n"), /lin@|203\.0\.113|offer|insert into/);
});

test("the table names no account, link or network, and rows that are over are cleared", async () => {
  await signsIn("lin@example.com", "no"); await opens("offer", "no");
  const rows = await db.select().from(rateLimits);
  assert.equal(rows.length, 2);
  for (const { key } of rows) assert.match(key, /^[0-9a-f]{64}$/);
  await later(16);
  await signsIn("wei@example.com", "no");
  assert.equal((await db.select().from(rateLimits)).length, 1);
});

test("whatever compares a password goes through the count", () => {
  const root = new URL("../", import.meta.url);
  const calls = ["app", "components", "lib"].flatMap((dir) => readdirSync(new URL(dir, root), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f.replaceAll("\\", "/")}`))
    .filter((f) => /(?<!\.test)\.tsx?$/.test(f))
    .flatMap((f) => readFileSync(new URL(f.split("/").map(encodeURIComponent).join("/"), root), "utf8").split("\n").filter((l) => /(?<!function )\bverify(User)?Password\(/.test(l)).map((l) => ({ f, counted: l.includes("tryPassword(") })));
  assert.deepEqual(calls.filter((c) => c.counted).map((c) => c.f).sort(), ["app/(admin)/settings/account/actions.ts", "app/p/[slug]/route.ts", "lib/auth.ts"]);
  // whoever publishes a link may set its password anyway; the form only asks whether the typed one is the one it has
  assert.deepEqual(calls.filter((c) => !c.counted).map((c) => c.f), ["lib/slides/publish-form.ts"]);
});
