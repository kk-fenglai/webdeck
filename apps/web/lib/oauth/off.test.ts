// A site where the variables of Google and Microsoft are not filled in, or not all of them: everything is as if there were no such thing.
import "../test-session";
import { migrated } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { db } from "../db";
import { accounts, members, orgs, users } from "../db/schema";
import { hashUserPassword } from "../password";
import { asked } from "./test-provider";
import { Browser, online, SITE, VARIABLES } from "./test-browser";

for (const name of Object.keys(VARIABLES)) delete process.env[name];
process.env.GOOGLE_CLIENT_ID = VARIABLES.GOOGLE_CLIENT_ID; // one of the two
process.env.GOOGLE_CLIENT_SECRET = "  ";
before(async () => {
  await migrated(); online();
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(users).values({ id: "lin", email: "lin@example.com", passwordHash: await hashUserPassword("old-password") });
  await db.insert(members).values({ orgId: "org", userId: "lin", role: "admin" });
});

test("no button on any page, and signing in with a password works", async () => {
  const browser = new Browser();
  for (const mode of ["", "register", "link", "forgot"]) assert.doesNotMatch((await browser.page("login", { mode })).html, /Google|Microsoft|或用邮箱/);
  assert.equal(await browser.withPassword("lin@example.com", "old-password"), "/home");
  assert.doesNotMatch((await browser.page("account")).html, /Google|Microsoft/);
});

test("the providers' addresses are refused, with nothing asked and nothing made", async () => {
  const browser = new Browser();
  for (const name of ["google", "microsoft-entra-id"]) for (const method of ["GET", "POST"] as const) for (const path of [`callback/${name}`, `callback/${name}?code=x&state=y`, `signin/${name}`]) {
    const { status, to } = await browser.visit(new URL(`${SITE}/api/auth/${path}`), method);
    assert.deepEqual([status, to], [404, null], `${method} ${path}`);
  }
  for (const by of ["google", "microsoft"] as const) assert.equal((await browser.press(by, "/pages/7")).href, `${SITE}/login?next=%2Fpages%2F7`);
  assert.deepEqual([asked, await db.select().from(accounts)], [[], []]);
});
