// Someone whom an AI app sends to /connect and who is not signed in, or new here: whichever way they sign in, they come back
// with the request as it was. And nothing of a request, a code or a token is printed on the way.
import { actAs, form } from "../test-session";
import { migrated } from "../db/test-db";
import test, { after, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { format } from "node:util";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "../db";
import { members, orgs, users } from "../db/schema";
import { hashUserPassword } from "../password";
import { allows, asks, calls, CLAUDE, codeIn, documents, internet, open, renew, SITE, trade, type Browser } from "./test-app";

process.env.NEXT_PUBLIC_APP_URL = SITE;
process.env.RESEND_API_KEY = "fake";
delete process.env.RESEND_BASE_URL;
const LOCAL = "http://localhost:3000", PASSWORD = "right-1234";
const LONG = asks(CLAUDE, { state: `${"long state 很长的状态 &=?#%/+ ".repeat(40)}end` });
let net: Awaited<ReturnType<typeof internet>>, mails: { text: string }[] = [], logged: string[] = [];
let login: typeof import("../../app/(auth)/login/actions"), Login: typeof import("../../app/(auth)/login/page").default, auth: typeof import("../auth");
let onboarding: typeof import("../../app/onboarding/actions"), Onboarding: typeof import("../../app/onboarding/page").default, connect: typeof import("../../app/connect/actions");
before(async () => {
  await migrated();
  [login, { default: Login }, auth, onboarding, { default: Onboarding }, connect] = await Promise.all([import("../../app/(auth)/login/actions"), import("../../app/(auth)/login/page"), import("../auth"), import("../../app/onboarding/actions"), import("../../app/onboarding/page"), import("../../app/connect/actions")]);
});
after(() => net.stop());
beforeEach(async () => {
  net?.stop(); mock.restoreAll(); mails = []; logged = [];
  net = await internet(documents);
  mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => { mails.push(JSON.parse(String(init?.body))); return Response.json({ id: "1" }); });
  for (const k of ["error", "warn", "log", "info", "debug"] as const) mock.method(console, k, (...a: unknown[]) => { logged.push(format(...a)); });
  await db.execute(sql`truncate users, orgs, rate_limits, verification_tokens cascade`);
  await db.insert(users).values({ id: "lin", email: "lin@example.com", passwordHash: await hashUserPassword(PASSWORD), emailVerified: new Date() });
  await db.insert(orgs).values({ id: "a", name: "Kaiyue", slug: "a" });
  await db.insert(members).values({ id: "lin-a", orgId: "a", userId: "lin", role: "rep" });
});

const nextOf = (to?: URL) => to!.searchParams.get("next")!;
const sent = (at: string) => Object.fromEntries(new URL(at, LOCAL).searchParams);
type Node = { props?: Record<string, unknown> & { children?: unknown } };
const nodes = (node: unknown): Node[] => (Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === "object" ? [node as Node, ...nodes((node as Node).props?.children)] : []);
/** What the page's form carries on to the next step. */
const carried = (page: unknown) => String(nodes(page).find((n) => n.props && "next" in n.props)!.props!.next);
const on = <T,>(session: string, run: () => Promise<T>) => actAs("", run, { session });
/** The sign-in page this address is, and the `next` its form sends. */
const signInPage = async (at: URL, more = {}) => carried((await on("", () => Login({ searchParams: Promise.resolve({ ...Object.fromEntries(at.searchParams), ...more }) }))).value);

/** They are back on /connect with every field, and can say yes. */
async function isBack(session: string, at: string) {
  assert.equal(new URL(at, LOCAL).pathname, "/connect");
  assert.deepEqual(sent(at), LONG);
  const who: Browser = { session }, { page } = await open(who, sent(at));
  assert.match(page, /把 Claude 连接到 Allpage/);
}

test("signed out: the sign-in page, a password, and back", async () => {
  const { to } = await open({ session: "" }, LONG);
  assert.equal(to!.pathname, "/login");
  const back = await on("", async () => login.passwordLogin(null, form({ email: "lin@example.com", password: PASSWORD, next: await signInPage(to!) })));
  await isBack(back.session, back.to!.href);
  assert.equal(codeIn(await allows({ session: back.session }, LONG)).slice(0, 3), "ac_");
});

test("by a link in a mail", async () => {
  const { to } = await open({ session: "" }, LONG);
  const next = await signInPage(to!, { mode: "link" });
  await on("", () => login.sendLink(null, form({ email: "lin@example.com", next })));
  const link = new URL(mails[0].text.match(/https?:\S+/)![0]);
  const res = await (auth.handlers.GET as (r: NextRequest) => Promise<Response>)(new NextRequest(link));
  const session = res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.includes("authjs.session-token="))!.split("session-token=")[1];
  await isBack(session, res.headers.get("location")!);
});

test("by a new password, from a mail", async () => {
  const { to } = await open({ session: "" }, LONG);
  await on("", async () => login.sendReset(null, form({ email: "lin@example.com", next: await signInPage(to!, { mode: "forgot" }) })));
  const link = new URL(mails[0].text.match(/https?:\S+/)![0]);
  const back = await on("", async () => login.setNewPassword(null, form({ token: link.searchParams.get("token")!, next: await signInPage(link), password: "new-password", confirm: "new-password" })));
  await isBack(back.session, back.to!.href);
});

for (const way of ["a company", "a space of their own"]) test(`someone new registers, makes ${way}, and is back`, async () => {
  const { to } = await open({ session: "" }, LONG);
  const { session, to: after } = await on("", async () => login.register(null, form({ email: "new@example.com", name: "New", password: PASSWORD, confirm: PASSWORD, next: await signInPage(to!, { mode: "register" }) })));
  assert.equal(after!.pathname, "/connect");
  const { to: first } = await open({ session }, sent(after!.href));
  assert.equal(first!.pathname, "/onboarding");
  const { value: page } = await on(session, () => Onboarding({ searchParams: Promise.resolve(Object.fromEntries(first!.searchParams)) }));
  const fields = form({ name: "Harbor", companyName: "Harbor", myName: "New", next: carried(page) });
  const made = await on(session, async () => { if (way !== "a company") fields.set("skip", "1"); await onboarding.createCompany(null, fields); });
  await isBack(session, made.to!.href);
});

test("with another account: signed out, and back with the request", async () => {
  const { session: old } = await actAs("lin", async () => {});
  const { to, session } = await on(old, () => connect.switchAccount(form(LONG)));
  assert.deepEqual([to!.pathname, session], ["/login", ""]);
  assert.deepEqual(sent(nextOf(to)), LONG);
});

test("only a page of this site is come back to", async () => {
  const { session } = await actAs("lin", async () => {});
  for (const next of ["https://evil.example/x", "//evil.example", "/\\evil.example", "/.//evil.example"]) {
    assert.equal((await on(session, () => Onboarding({ searchParams: Promise.resolve({ next }) }))).to!.href, `${LOCAL}/home`, next);
    await db.insert(users).values({ id: "new", email: "new@example.com" });
    const { session: fresh } = await actAs("new", async () => {});
    assert.equal((await on(fresh, () => onboarding.createCompany(null, form({ skip: "1", next, myName: "New" })))).to!.href, `${LOCAL}/home`, next);
    await db.delete(members).where(eq(members.userId, "new"));
    await db.execute(sql`update orgs set settings = '{}'`);
    await db.delete(users).where(eq(users.id, "new"));
  }
});

test("no code, token or state is printed, nor its hash, also when the database fails on the way", async () => {
  const state = "state-that-is-the-apps-own", { session } = await actAs("lin", async () => {});
  const secrets = [state];
  const code = codeIn(await allows({ session }, asks(CLAUDE, { state }))), { body } = await trade(code), next = await renew(body.refresh_token);
  secrets.push(code, body.access_token, body.refresh_token, next.body.access_token, next.body.refresh_token);
  await calls(next.body.access_token);
  await calls("at_wrong");
  secrets.push(codeIn(await allows({ session }, asks(CLAUDE, { state }))));
  const thrown: string[] = [], tries = async (run: () => Promise<unknown>) => { try { await run(); } catch (e) { thrown.push(format("⨯", e), format(new Error("outer", { cause: e }))); } };
  await db.execute(sql`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`);
  try {
    for (const on of ["insert", "update", "delete"]) {
      await db.execute(sql.raw(`create trigger refuse before ${on} on connection_secrets for each row execute function refuse()`));
      await db.execute(sql`update connections set last_used_at = null`);
      await tries(() => allows({ session }, asks(CLAUDE, { state })));
      await tries(() => trade(secrets.at(-1)!));
      await tries(() => renew(next.body.refresh_token));
      await tries(() => calls(next.body.access_token));
      await db.execute(sql`drop trigger refuse on connection_secrets`);
    }
    await db.execute(sql`alter table connection_secrets rename to gone`);
    try { for (const run of [() => trade(code), () => renew(body.refresh_token), () => calls(next.body.access_token), () => allows({ session }, asks(CLAUDE, { state }))]) await tries(run); } finally { await db.execute(sql`alter table gone rename to connection_secrets`); }
  } finally { await db.execute(sql`drop function refuse cascade`); }
  assert.ok(thrown.length >= 12, `${thrown.length} failures`);
  const printed = [...logged, ...thrown].join("\n");
  for (const secret of secrets) for (const form of [secret, secret.slice(3), createHash("sha256").update(secret).digest("hex")]) assert.ok(!printed.includes(form), `printed: ${secret.slice(0, 6)}…`);
});
