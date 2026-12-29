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
process.env.RESEND_API_KEY = "fake";
const mails: { to: string; text: string }[] = [];
before(async () => {
  await migrated(); online(mails);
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

test("someone without a password who signs up again is told of the mail, and of no button", async () => {
  await db.insert(users).values({ id: "wei", email: "wei@example.com" });
  assert.equal(await new Browser().register("wei@example.com", "new-password"), "这个邮箱已有账号，但还没有密码。请到登录页点「忘记密码？」，用邮件里的链接设置。");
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

test("a wrong password, the first mail link and the page that makes a space say nothing of buttons", async () => {
  const { passwordLogin } = await import("../../app/(auth)/login/actions"), { form } = await import("../test-session"), browser = new Browser();
  assert.deepEqual((await browser.run(() => passwordLogin(null, form({ email: "lin@example.com", password: "not-it" })))).value, { error: "邮箱或密码不正确。", email: "lin@example.com" });
  await db.insert(accounts).values({ userId: "lin", type: "oidc", provider: "google", providerAccountId: "1001" });
  await browser.mailLink("lin@example.com");
  const { html } = await browser.visit(new URL(/http\S+/.exec(mails.at(-1)!.text)![0]));
  assert.ok(html.includes("什么都不改，回登录页<") && !html.includes("按钮"), html);
  await db.insert(users).values({ id: "ming", email: "ming@example.com", passwordHash: await hashUserPassword("old-password") });
  await browser.withPassword("ming@example.com", "old-password");
  const page = (await browser.page("onboarding")).html;
  assert.ok(page.includes("正在用 ming@example.com 新建账号") && page.includes("我已经有账号") && !page.includes("删掉") && !/Google|Microsoft/.test(page));
  assert.equal(await browser.haveAccount(), "/login?own=left");
  assert.match((await browser.page("login", { own: "left" })).html, /role="alert"[^>]*>已经退出。请用以前的办法登录你原来的账号。</);
});
