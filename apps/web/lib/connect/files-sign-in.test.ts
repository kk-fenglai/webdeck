// Whoever opens the link to hand over files without being signed in comes back to that very link, whichever way they sign in.
// The site's own pages, actions and routes run against a real database; only Google, Microsoft and the mail service are played.
import "../test-session";
import { closed, migrated } from "../db/test-db";
import test, { after, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { isValidElement, type ReactNode } from "react";
import { FileDrop } from "@/components/file-drop";
import { db } from "../db";
import { accounts, connections, members, orgs, users } from "../db/schema";
import { Browser, online, read, SITE, VARIABLES } from "../oauth/test-browser";
import { cancels, COMPANY, type Name, type Person } from "../oauth/test-provider";
import { hashUserPassword } from "../password";
import { form, shown } from "../test-session";
import { filesPath, newBatch, seal } from "./files";
import { resource } from "./request";
import { connected, documents, internet, SITE as APP_SITE } from "./test-app";

process.env.RESEND_API_KEY = "fake";
Object.assign(process.env, VARIABLES);
const EMAIL = "lin@example.com", OLD = "old-password", NEW = "new-password", OID = "aaaaaaaa-0000-4000-8000-000000000001";
const PEOPLE: Record<Name, Person> = { google: { sub: "1001", email: EMAIL, name: "Lin", hd: "example.com" }, microsoft: { sub: OID, email: EMAIL, name: "Lin" } };
const mails: { to: string; text: string }[] = [];
let passwordHash: string, net: Awaited<ReturnType<typeof internet>>, link: string;

before(async () => { await migrated(); net = await internet(documents); passwordHash = await hashUserPassword(OLD); });
after(async () => { net.stop(); await closed(); });
beforeEach(async () => {
  mails.length = 0;
  await db.execute(sql`truncate users, orgs, rate_limits, verification_tokens cascade`);
  await db.insert(users).values({ id: "lin", email: EMAIL, passwordHash, emailVerified: new Date() });
  await db.insert(orgs).values({ id: "a", name: "Kaiyue", slug: "a" });
  await db.insert(members).values({ id: "lin-a", orgId: "a", userId: "lin", role: "rep" });
  process.env.NEXT_PUBLIC_APP_URL = APP_SITE;
  await connected({ user: "lin", space: "lin.a" });
  process.env.NEXT_PUBLIC_APP_URL = SITE;
  // a connection counts at the address it was made at
  const [{ id }] = await db.update(connections).set({ resource: resource() }).returning();
  link = filesPath(await seal("page", newBatch(id)));
  mock.restoreAll(); online(mails);
});

const has = (node: unknown, type: unknown): boolean => Array.isArray(node) ? node.some((n) => has(n, type)) : isValidElement<Record<string, unknown>>(node) && (node.type === type || Object.values(node.props).some((v) => has(v, type)));
/** Opens an address of the page for files: where they are sent, what it says, and whether files can be added. */
async function open(browser: Browser, address: string) {
  const at = new URL(address, SITE);
  assert.equal(at.pathname, "/connect/files");
  const { default: Files } = await import("../../app/connect/files/page");
  const { value, to } = await browser.run(() => Files({ searchParams: Promise.resolve(Object.fromEntries(at.searchParams)) }));
  return { to, says: shown(value as ReactNode).join(" "), drop: has(value, FileDrop) };
}
/** A browser nobody is signed in to, sent to the sign-in page by the link, and where that page is to lead back to. */
async function sentToSignIn() {
  const browser = new Browser(), { to } = await open(browser, link);
  assert.equal(to?.pathname, "/login");
  return { browser, next: read(to!.href).get("next")! };
}
const login = () => import("../../app/(auth)/login/actions");
const went = (to?: URL) => to && to.pathname + to.search;
const inMail = () => new URL(/https?:\S+/.exec(mails.at(-1)!.text)![0]);

const WAYS: Record<string, (browser: Browser, next: string) => Promise<string | null | undefined>> = {
  "a password": async (browser, next) => { const { passwordLogin } = await login(); return went((await browser.run(() => passwordLogin(null, form({ email: EMAIL, password: OLD, next })))).to); },
  "a link in a mail": async (browser, next) => { await browser.mailLink(EMAIL, next); return (await browser.visit(inMail())).to; },
  Google: (browser, next) => browser.signIn("google", PEOPLE.google, { next }),
  Microsoft: async (browser, next) => {
    await db.insert(accounts).values({ userId: "lin", type: "oidc", provider: "microsoft-entra-id", providerAccountId: `${COMPANY}.${OID}` });
    return browser.signIn("microsoft", PEOPLE.microsoft, { next });
  },
};
for (const [way, signIn] of Object.entries(WAYS)) test(`signing in with ${way} leads back to the same link, where files can be added`, async () => {
  const { browser, next } = await sentToSignIn();
  const back = await signIn(browser, next);
  assert.equal(back, link);
  assert.equal(await browser.whoIs(), "lin");
  assert.equal((await open(browser, back!)).drop, true);
});

test("a try with Google or Microsoft that did not let them in keeps the link for the next one", async () => {
  const { browser, next } = await sentToSignIn();
  assert.equal(read((await browser.visit(cancels(await browser.press("google", next)))).to).get("next"), link);
  const other = await browser.signIn("microsoft", PEOPLE.microsoft, { next });
  assert.deepEqual([read(other).get("oauth"), read(other).get("next")], ["other-way", link]);
});

test("a new account leads back to the link too, and is told that it is for somebody else", async () => {
  const { browser, next } = await sentToSignIn(), { register } = await login();
  const { to } = await browser.run(() => register(null, form({ email: "wei@example.com", password: NEW, confirm: NEW, next })));
  assert.equal(went(to), link);
  const { says, drop } = await open(browser, link);
  assert.match(says, /这个链接是给另一个账号的/);
  assert.equal(drop, false);
});

test("a password that is set on the way leads back to the link, which says that the app has to connect again", async () => {
  const { browser, next } = await sentToSignIn(), { sendReset } = await login();
  await browser.run(() => sendReset(null, form({ email: EMAIL, next })));
  const mailed = inMail().searchParams;
  assert.equal(await browser.resetPassword({ token: mailed.get("token")!, next: mailed.get("next")!, password: NEW, confirm: NEW }), link);
  assert.match((await open(browser, link)).says, /这个连接已经断开/);
});

test("the first link in a mail, which asks for a new password, leads back to the link too", async () => {
  await db.update(users).set({ emailVerified: null }).where(eq(users.id, "lin"));
  const { browser, next } = await sentToSignIn();
  await browser.mailLink(EMAIL, next);
  const page = await browser.visit(inMail());
  assert.equal(page.to, null, "a first link asks for a new password");
  assert.equal(await browser.saveFirst(page.html, "third-password"), link);
});
