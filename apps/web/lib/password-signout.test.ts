// Changing the password signs every other device out and keeps this one. The site's own actions, its sign-in page and
// Auth.js run against a real database; a device is the session cookie its browser holds.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { newEmailChange } from "./account";
import { membershipForToken } from "./api-auth";
import { hashToken } from "./api-tokens";
import { db } from "./db";
import { apiTokens, members, orgs, users, verificationTokens } from "./db/schema";
import { DICT } from "./i18n/dict";
import { hashUserPassword, verifyUserPassword } from "./password";

const SITE = "http://localhost:3000";
const PAGE = "/settings/account";
const EMAIL = "lin@example.com", OLD = "old-password", NEW = "new-password";
process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = SITE;

let account: typeof import("../app/(admin)/settings/account/actions");
let login: typeof import("../app/(auth)/login/actions");
let loginPage: typeof import("../app/(auth)/login/page").default;
let accountPage: typeof import("../app/(admin)/settings/account/page").default;
let confirmEmail: typeof import("../app/api/account/confirm-email/route");
let auth: typeof import("./auth");
let tenant: typeof import("./tenant");
let oldHash: string;
before(async () => {
  await migrated();
  account = await import("../app/(admin)/settings/account/actions");
  login = await import("../app/(auth)/login/actions");
  ({ default: loginPage } = await import("../app/(auth)/login/page"));
  ({ default: accountPage } = await import("../app/(admin)/settings/account/page"));
  confirmEmail = await import("../app/api/account/confirm-email/route");
  auth = await import("./auth");
  tenant = await import("./tenant");
  oldHash = await hashUserPassword(OLD);
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
});
beforeEach(async () => {
  mock.restoreAll();
  await db.delete(users);
  await db.insert(users).values([{ id: "lin", email: EMAIL, name: "Lin", passwordHash: oldHash, emailVerified: new Date() }, { id: "wei", email: "wei@example.com", name: "Wei" }]);
  await db.insert(members).values(["lin", "wei"].map((userId) => ({ id: `m-${userId}`, orgId: "org", userId, role: "admin" as const })));
});

/** Runs something in the browser that holds `session`. */
const on = <T>(session: string, run: () => Promise<T>, headers?: Record<string, string>) => actAs("", run, { session, headers, cookies: { lang: "zh" } });
const whoIs = async (session: string) => (await on(session, () => tenant.currentUser())).value?.id ?? null;
/** A device whose cookie was made before cookies had a version. */
const older = async (userId: string) => (await actAs(userId, async () => {})).session;
const withPassword = (password = OLD) => on("", () => login.passwordLogin(null, form({ email: EMAIL, password })));
const change = (session: string, password = NEW, current = OLD, confirm = password) => on(session, () => account.setPassword(form({ current, password, confirm })));
const stored = async () => (await db.select().from(users).where(eq(users.id, "lin")))[0];
const address = (to?: URL) => (to ? to.pathname + to.search : undefined);

type Handler = (req: NextRequest) => Promise<Response>;
const cookieOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("authjs.session-token="))?.split("=")[1] ?? "";
async function withLink(email: string) {
  const token = `link-${Math.random()}`;
  await db.insert(verificationTokens).values({ identifier: email, token: createHash("sha256").update(`${token}${process.env.AUTH_SECRET}`).digest("hex"), expires: new Date(Date.now() + 60_000) });
  return cookieOf(await (auth.handlers.GET as Handler)(new NextRequest(`${SITE}/api/auth/callback/resend?token=${token}&email=${encodeURIComponent(email)}&callbackUrl=${encodeURIComponent(SITE)}`)));
}

type Node = { props?: Record<string, unknown> & { children?: unknown } };
const nodes = (node: unknown): Node[] => (Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === "object" ? [node as Node, ...nodes((node as Node).props?.children)] : []);
/** The sign-in page at this address: where it sends the browser on to, or what stands above its form. */
async function signInPage(session: string, at: URL) {
  const { value, to } = await on(session, () => loginPage({ searchParams: Promise.resolve(Object.fromEntries(at.searchParams)) }));
  const shown = nodes(value).find((n) => n.props && "next" in n.props)?.props;
  return { to: address(to), next: shown?.next, notice: shown?.notice };
}

test("a cookie from before there were versions stays signed in", async () => {
  assert.equal(await whoIs(await older("lin")), "lin");
  assert.equal(await whoIs(await older("wei")), "wei");
});

test("changing the password signs the other devices out and keeps this one, on the account page", async () => {
  const here = (await withPassword()).session, others = [(await withPassword()).session, await withLink(EMAIL), await older("lin")];
  for (const d of [here, ...others]) assert.equal(await whoIs(d), "lin");
  const { to, session } = await change(here);
  assert.equal(address(to), `${PAGE}?saved=password`);
  assert.equal(await whoIs(session), "lin");
  for (const d of others) assert.equal(await whoIs(d), null);
  const { value } = await on(session, () => accountPage({ searchParams: Promise.resolve({ saved: "password" }) }));
  assert.ok(nodes(value).some((n) => n.props?.children === "已保存。"));
  assert.equal(await whoIs(await older("wei")), "wei");
});

test("after a change, signing in works both ways, and the next change ends those sessions too", async () => {
  const { session } = await change(await older("lin"));
  const password = (await withPassword(NEW)).session, link = await withLink(EMAIL);
  for (const d of [session, password, link]) assert.equal(await whoIs(d), "lin");
  const next = await change(link, "third-password", NEW);
  assert.equal(await whoIs(next.session), "lin");
  for (const d of [session, password, link]) assert.equal(await whoIs(d), null);
});

test("a device that was signed out cannot renew its cookie into a valid one", async () => {
  const other = (await withPassword()).session, old = await older("lin");
  const { session } = await change((await withPassword()).session);
  const { GET, POST } = auth.handlers as Record<"GET" | "POST", Handler>;
  const url = `${SITE}/api/auth/session`;
  for (const [device, is] of [[other, null], [old, null], [session, "lin"]] as const) {
    const cookie = `authjs.session-token=${device}`;
    const renewed = cookieOf(await GET(new NextRequest(url, { headers: { cookie } })));
    assert.ok(renewed && renewed !== device);
    assert.equal(await whoIs(renewed), is);
    const csrf = await GET(new NextRequest(`${SITE}/api/auth/csrf`));
    const { csrfToken } = await csrf.json() as { csrfToken: string };
    const updated = cookieOf(await POST(new NextRequest(url, {
      method: "POST", headers: { cookie: [cookie, ...csrf.headers.getSetCookie().map((c) => c.split(";")[0])].join("; "), "content-type": "application/json" },
      body: JSON.stringify({ csrfToken, data: { sessionVersion: 1, user: { id: "lin", sessionVersion: 1 } } }),
    })));
    assert.ok(updated && updated !== device);
    assert.equal(await whoIs(updated), is);
  }
});

test("a device that was signed out gets the sign-in page once, and comes back to its page after signing in", async () => {
  const other = (await withPassword()).session;
  await change((await withPassword()).session);
  const at = "/slides/abc?tab=files";
  const { to } = await on(other, () => tenant.requireMembership(), { "x-webdeck-path": at });
  assert.equal(to!.pathname, "/login");
  assert.deepEqual(await signInPage(other, to!), { to: undefined, next: at, notice: null });
  const again = await on(other, () => login.passwordLogin(null, form({ email: EMAIL, password: NEW, next: at })));
  assert.equal(address(again.to), at);
  assert.equal(await whoIs(again.session), "lin");
  assert.equal((await signInPage(again.session, to!)).to, at);
});

test("two changes at once: the password that was kept is the one whose device stays", async () => {
  const devices = [(await withPassword()).session, (await withPassword()).session], other = await older("lin");
  const passwords = ["first-password", "second-password"];
  const after = await Promise.all(devices.map((d, i) => change(d, passwords[i])));
  const { passwordHash } = await stored();
  const kept = await Promise.all(passwords.map((p) => verifyUserPassword(p, passwordHash)));
  assert.equal(kept.filter(Boolean).length, 1);
  assert.deepEqual(await Promise.all(after.map((a) => whoIs(a.session))), kept.map((k) => (k ? "lin" : null)));
  for (const d of [...devices, other]) assert.equal(await whoIs(d), null);
  for (const p of passwords) assert.equal(await whoIs((await withPassword(p)).session), p === passwords[kept.indexOf(true)] ? "lin" : null);
});

const CHANGED = "密码已经改好，但这台设备没能重新登录。请用新密码登录。";
const FAILURES: [name: string, email: string, fail: () => Promise<unknown>, over: () => Promise<unknown>][] = [
  ["the database stops answering", EMAIL, async () => {
    const select = db.select.bind(db), site = db as unknown as { transaction: (run: unknown) => Promise<unknown> }, transaction = site.transaction.bind(db);
    let gone = false;
    mock.method(site, "transaction", (run: unknown) => transaction(run).finally(() => { gone = true; }));
    mock.method(db, "select", ((fields: never) => { if (gone) throw new Error("no connection"); return select(fields); }) as never);
  }, async () => mock.restoreAll()],
  ["the sign-in address moves", "moved@example.com", async () => {
    await db.execute(sql`create function moved() returns trigger as 'begin new.email := ''moved@example.com''; return new; end' language plpgsql`);
    await db.execute(sql`create trigger moved before update of password_hash on users for each row execute function moved()`);
  }, () => db.execute(sql`drop function moved cascade`)],
];
for (const [name, email, fail, over] of FAILURES) test(`${name} right after the change: the sign-in page says the password is changed`, async () => {
  const here = (await withPassword()).session, other = (await withPassword()).session;
  const log = mock.method(console, "error", () => {});
  await fail();
  try {
    const { to, session } = await change(here);
    assert.equal(to!.pathname, "/login");
    assert.deepEqual(await signInPage(session, to!), { to: undefined, next: PAGE, notice: CHANGED });
  } finally { await over(); }
  assert.doesNotMatch(log.mock.calls.map((c) => c.arguments.join(" ")).join("\n"), /example\.com|new-password/);
  for (const d of [here, other]) assert.equal(await whoIs(d), null);
  const again = await on("", () => login.passwordLogin(null, form({ email, password: NEW, next: PAGE })));
  assert.equal(address(again.to), PAGE);
  assert.equal(await whoIs(again.session), "lin");
  assert.match(DICT[CHANGED], /^Your password has been changed/);
});

test("a wrong, short or mistyped password signs nobody out", async () => {
  const devices = [(await withPassword()).session, await withLink(EMAIL), await older("lin")];
  for (const [pw, run] of [["wrong", () => change(devices[0], NEW, "not-it")], ["short", () => change(devices[0], "short")], ["mismatch", () => change(devices[0], NEW, OLD, "something-else")]] as const) {
    const { to, session } = await run();
    assert.equal(address(to), `${PAGE}?pw=${pw}`);
    assert.equal(session, devices[0]);
  }
  for (const d of devices) assert.equal(await whoIs(d), "lin");
  assert.equal((await stored()).passwordHash, oldHash);
});

test("a new name, language or sign-in address and signing out leave the other devices alone, and a password change leaves Claude's token alone", async () => {
  const { session: here } = await change(await older("lin"));
  const other = (await withPassword(NEW)).session;
  await on(here, () => account.updateProfile("org", { name: { was: "Lin", now: "Lin Wei" } }));
  await on(here, () => account.setLanguage(form({ lang: "en" })));
  const { token, hash, expiresAt } = newEmailChange(new Date());
  await db.update(users).set({ pendingEmail: "lin2@example.com", pendingEmailHash: hash, pendingEmailExpires: expiresAt }).where(eq(users.id, "lin"));
  mock.method(globalThis, "fetch", async () => Response.json({ id: "1" }));
  await on(here, () => confirmEmail.POST(new NextRequest(`${SITE}/api/account/confirm-email`, { method: "POST", body: form({ token }) })));
  assert.equal((await stored()).email, "lin2@example.com");
  const out = await on(here, () => auth.signOut({ redirectTo: "/login" }));
  assert.equal(await whoIs(out.session), null);
  assert.equal(await whoIs(other), "lin");

  await db.insert(apiTokens).values({ orgId: "org", userId: "lin", name: "laptop", prefix: "wd_x", hash: hashToken(`wd_${"x".repeat(40)}`) });
  assert.equal(await whoIs((await change(other, "third-password", NEW)).session), "lin");
  assert.equal((await membershipForToken(`Bearer wd_${"x".repeat(40)}`))?.user.id, "lin");
});

test("who is signed in is decided in one place, and so is how a password is replaced and an address changed", () => {
  const web = fileURLToPath(new URL("../", import.meta.url));
  const files = execFileSync("git", ["ls-files", "app", "components", "lib"], { cwd: web, encoding: "utf8" }).split("\n").filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$|\/test-/.test(f));
  const sources = files.map((f) => [f, readFileSync(web + f, "utf8")] as const);
  // the reader route only asks whether to count the visit
  assert.deepEqual(sources.filter(([, s]) => /import \{[^}]*\bauth\b[^}]*\} from "@\/lib\/auth"/.test(s)).map(([f]) => f), ["app/p/[slug]/route.ts", "lib/tenant.ts"]);
  const having = (what: RegExp) => sources.filter(([, s]) => what.test(s)).map(([f]) => f);
  assert.deepEqual(having(/\.set\(\{(?:\$\{[^}]*\}|[^}])*\bpasswordHash\b/), ["lib/account-password.ts"]);
  assert.match(sources.find(([f]) => f === "lib/account-password.ts")![1], /passwordHash, sessionVersion: sql/);
  // whoever is added here shows that it asks for the current password, or for a link that only the account's mailbox gets
  assert.deepEqual(having(/\breplacePassword\(tx, /), ["app/(admin)/settings/account/actions.ts", "lib/first-link.ts", "lib/password-reset.ts"]);
  assert.deepEqual(having(/update\(users\)\s*\.set\(\{(?:\$\{[^}]*\}|[^}])*?(?<=[{,]\s*)email\b/), ["app/api/account/confirm-email/route.ts"]);
  assert.deepEqual(having(/update\(users\)\s*\.set\((?!\{)/), []);
  assert.deepEqual(having(/insert\(users\)/), ["app/(auth)/login/actions.ts", "lib/oauth/accounts.ts"]);
  // whoever adds a way in shows that the person is the account's: the rules are in lib/oauth/accounts alone
  assert.deepEqual(having(/insert\(accounts\)/), ["lib/oauth/accounts.ts"]);
});
