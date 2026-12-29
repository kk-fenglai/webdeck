// Temporary: walk.mts <zh|en>-<desktop|phone>. Google and Microsoft on (:3000), both off (:3001), on one database.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { Client } = web("pg"), { chromium } = web("playwright-core"), { translate } = web("./lib/i18n/core.ts");
const [lang, view] = process.argv[2].split("-") as ["zh" | "en", string], c = `${lang}-${view}`, phone = view === "phone";
const t = (s: string, v?: object) => translate(lang, s, v) as string, SITE = "http://localhost:3000", OFF = "http://localhost:3001";
const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
let ran = 0, passed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${c}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
const browser = await chromium.launch(), problems: string[] = [], outside: string[] = [];
type Who = { sub: string; email?: string; name?: string; hd?: string } | "cancel";
let who: Who = "cancel";
async function fresh() {
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, hasTouch: phone, isMobile: phone, locale: lang === "zh" ? "zh-CN" : "en-US" });
  await ctx.addCookies([["lang", lang], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
  ctx.setDefaultTimeout(15_000);
  await ctx.route(/^https:\/\/(accounts\.google\.com|login\.microsoftonline\.com)\//, async (r: any) => {
    const back = await (await fetch("http://127.0.0.1:3493/_/back", { method: "POST", body: JSON.stringify({ page: r.request().url(), person: who, cancel: who === "cancel" }) })).text();
    await r.fulfill({ contentType: "text/html", body: `<h1>The provider</h1><a id="go" href="${back.replaceAll("&", "&amp;")}">go</a>` });
  });
  const page = await ctx.newPage();
  page.on("request", (r: any) => { const { host } = new URL(r.url()); if (!/^localhost:300[01]$|^accounts\.google\.com$|^login\.microsoftonline\.com$|^$/.test(host)) outside.push(r.url()); });
  page.on("pageerror", (e: Error) => problems.push(String(e))); page.on("console", (m: any) => { if (m.type() === "error" && !m.location().url.startsWith("https://")) problems.push(`${m.text()} ${m.location().url}`); });
  return page;
}
const text = (page: any) => page.evaluate(() => document.body.innerText) as Promise<string>;
const shot = async (page: any, name: string) => {
  check(`${name}: nothing runs off the side`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.waitForTimeout(300); const d: Buffer = await page.screenshot({ type: "jpeg", quality: 55, fullPage: !name.startsWith("dialog") });
  d.toString("base64").match(/.{1,4000}/g)!.forEach((x, i) => console.log(`SHOT ${name}-${c} ${i} ${x}`));
};
const says = async (page: any, what: string, words: string) => { const ok = await page.getByText(words, { exact: false }).first().waitFor().then(() => true, () => false); check(what, ok, ok ? "" : [page.url(), (await text(page)).slice(0, 600)]); };
const go = (page: any, path: string, site = SITE) => page.goto(site + path, { waitUntil: "networkidle" });
const at = (page: any) => page.url().replace(SITE, "");
const G = t("使用 Google 账号登录"), M = t("使用 Microsoft 账号登录");
/** Presses a button that leads to the provider, answers there as `as`, and waits to be back. */
async function through(page: any, press: () => Promise<unknown>, as: Who) {
  who = as; await press(); await page.locator("#go").click(); await page.waitForURL(SITE + "/**"); await page.waitForLoadState("networkidle");
}
const button = (page: any, name: string) => page.getByRole("button", { name, exact: true });
const row = (page: any, name: string) => page.locator("div.min-h-\\[60px\\]").filter({ hasText: name });
/** The link in the last mail to an address, from the server's log. */
const mailed = async (to: string) => {
  for (let i = 0; i < 40; i++) { const log = readFileSync(process.env.SITE_LOG!, "utf8"), i2 = log.lastIndexOf(`→ ${to}]`); const link = i2 < 0 ? null : /http:\/\/localhost:3000\/\S+/.exec(log.slice(i2)); if (link) return link[0]; await new Promise((r) => setTimeout(r, 250)); }
  throw new Error(`no mail to ${to}`);
};
try {
  const page = await fresh(), mine = `lin-${c}@example.com`;
  for (const [mode, name] of [["", "login"], ["?mode=register", "register"]]) {
    await go(page, `/login${mode}`, OFF); check(`${name}, nothing filled in: no buttons`, !/Google|Microsoft/.test(await text(page)));
  }
  await shot(page, "off-register");
  check("nothing filled in: the callback is refused", (await page.request.get(`${OFF}/api/auth/callback/google?code=x&state=y`)).status() === 404);
  for (const [mode, name] of [["", "login"], ["?mode=register", "register"], ["?mode=link", "link"]]) {
    await go(page, `/login${mode}`); check(`${name}: both buttons`, await button(page, G).isVisible() && await button(page, M).isVisible());
    check(`${name}: both drawings are there`, await page.evaluate(() => [...document.images].length === 2 && [...document.images].every((i) => i.naturalWidth > 0)));
    check(`${name}: each drawing is in the middle of its place`, await page.evaluate(() => [...document.images].every((i) => { const a = i.getBoundingClientRect(), b = i.parentElement!.getBoundingClientRect(); return Math.abs(a.x + a.width / 2 - b.x - b.width / 2) < 1 && Math.abs(a.y + a.height / 2 - b.y - b.height / 2) < 1; })));
    await shot(page, name);
  }
  await go(page, "/login?next=%2Fpages%2F7");
  await through(page, () => button(page, G).click(), "cancel");
  await says(page, "cancelled: it says so", t("你在 {who} 那边取消了，还没有登录。可以再试一次，也可以用邮箱登录。", { who: "Google" }));
  check("and the way on is kept", at(page).includes("next=%2Fpages%2F7"), at(page)); await shot(page, "cancelled");

  // someone new, by Google, on the way to /connect
  const connect = "/connect?client_id=https%3A%2F%2Fexample.com%2Fapp&redirect_uri=https%3A%2F%2Fexample.com%2Fback&state=a%26b";
  const newcomer = await fresh();
  await go(newcomer, connect); check("/connect asks to sign in", at(newcomer).startsWith("/login?next=%2Fconnect"), at(newcomer));
  await through(newcomer, () => button(newcomer, G).click(), { sub: `g-${c}`, email: `new-${c}@example.com`, name: "Wei", hd: "example.com" });
  check("new by Google: makes a space first, and /connect is kept", at(newcomer).startsWith("/onboarding?next=%2Fconnect"), at(newcomer)); await shot(newcomer, "onboarding");
  const [made] = (await db.query("select * from users where email = $1", [`new-${c}@example.com`])).rows;
  check("one account, confirmed, without a picture", !!made?.email_verified && made.image === null && made.password_hash === null, made);

  // the address has an account that nobody confirmed
  const lin = await fresh();
  await go(lin, "/login");
  await through(lin, () => button(lin, G).click(), { sub: `w-${c}`, email: mine, name: "Lin", hd: "example.com" });
  await says(lin, "an address that has an account: how to go on", t("登录与安全")); await shot(lin, "other-way");
  check("nobody is signed in", !(await lin.context().cookies()).some((x: any) => x.name === "authjs.session-token"));
  await lin.locator('input[name="email"]').fill(mine); await lin.locator('input[name="password"]').fill("walk-password");
  await button(lin, t("登录")).click(); await lin.waitForURL("**/settings/account");
  check("signing in the old way leads to where it is added", true); await lin.waitForLoadState("networkidle"); await shot(lin, "account-none");
  await row(lin, "Google").getByRole("button").click(); await shot(lin, "dialog-bind");
  await lin.locator('dialog input[name="current"], [role="dialog"] input[name="current"]').first().fill("not-it"); await button(lin, t("绑定 {who}", { who: "Google" })).click();
  await says(lin, "a wrong password is said in the dialog", t("当前密码不正确。")); await shot(lin, "dialog-bind-wrong");
  await lin.locator('[role="dialog"] input[name="current"], dialog input[name="current"]').first().fill("walk-password");
  await through(lin, () => button(lin, t("绑定 {who}", { who: "Google" })).click(), { sub: `w-${c}`, email: mine, name: "Lin", hd: "example.com" });
  check("back on the account page", at(lin) === "/settings/account?saved=provider", at(lin));
  check("Google is linked, Microsoft is not", (await row(lin, "Google").innerText()).includes(t("已绑定")) && (await row(lin, "Microsoft").innerText()).includes(t("未绑定"))); await shot(lin, "account-one");
  const second = await fresh(); await go(second, "/login?next=%2Fsettings%2Faccount");
  await through(second, () => button(second, G).click(), { sub: `w-${c}`, email: `moved-${c}@example.com`, name: "Lin" });
  check("another device signs in with it, under another address there", at(second) === "/settings/account" && (await text(second)).includes(mine), at(second));
  await row(lin, t("登录密码")).getByRole("button").click(); await says(lin, "changing the password names it", t("同时解绑 {who}", { who: "Google" })); await shot(lin, "dialog-password");
  await go(lin, "/settings/account"); await row(lin, "Google").getByRole("button").click(); await shot(lin, "dialog-unbind");
  await lin.locator('[role="dialog"] input[name="current"], dialog input[name="current"]').first().fill("walk-password"); await button(lin, t("解绑 {who}", { who: "Google" })).click();
  await lin.waitForURL("**/settings/account?saved=provider"); await lin.waitForLoadState("networkidle");
  check("taken off, and this device stays", (await row(lin, "Google").innerText()).includes(t("未绑定")));
  await go(second, "/settings/account"); check("the other device has to sign in again", at(second).startsWith("/login"), at(second));

  // someone new by Microsoft, whose address nobody vouches for
  const ms = await fresh(), msMail = `ms-${c}@example.com`, oid = `aaaaaaaa-0000-4000-8000-${Buffer.from(c.slice(0, 6)).toString("hex").padEnd(12, "0")}`;
  await go(ms, "/login?mode=register"); await through(ms, () => button(ms, M).click(), { sub: oid, email: msMail, name: "Ming" });
  check("new by Microsoft: on to making a space", at(ms).startsWith("/onboarding"), at(ms));
  const [mu] = (await db.query("select * from users where email = $1", [msMail])).rows; check("the address is not taken as confirmed", mu && mu.email_verified === null, mu);
  await db.query("insert into orgs (id, name, slug) values ($1, 'Ming', $1)", [`o-${mu.id}`]); await db.query("insert into members (id, org_id, user_id, role) values ($1, $1, $2, 'admin')", [`o-${mu.id}`, mu.id]);
  await go(ms, "/settings/account"); await row(ms, "Microsoft").getByRole("button").click(); await says(ms, "without a password: set one first", t("保存后，{who} 登录会解绑，因为这个邮箱还没有确认过。设好密码后，可以到「个人账号」重新绑定。", { who: "Microsoft" })); await shot(ms, "dialog-no-password");
  await button(ms, t("发送设置链接")).click(); const reset = await mailed(msMail);
  const mailbox = await fresh(); await go(mailbox, reset.replace(SITE, "")); await says(mailbox, "the reset page says what goes", t("保存后，{who} 登录会解绑，因为这个邮箱还没有确认过。设好密码后，可以到「个人账号」重新绑定。", { who: "Microsoft" })); await shot(mailbox, "reset");
  await go(mailbox, "/login?mode=link"); await mailbox.locator('input[name="email"]').fill(msMail); await button(mailbox, t("发送登录链接")).click(); await mailbox.waitForURL("**/login?sent=1");
  const first = await mailed(msMail); await mailbox.goto(first); check("the first mail link names it", (await text(mailbox)).includes("Microsoft"), await text(mailbox)); await shot(mailbox, "first-link");

  // things nobody should do
  const evil = await fresh(); await go(evil, "/login?next=https%3A%2F%2Fevil.example%2F");
  await through(evil, () => button(evil, G).click(), { sub: `g-${c}`, email: `new-${c}@example.com`, name: "Wei", hd: "example.com" });
  check("on the way to another site: stays here", evil.url().startsWith(SITE) && !evil.url().includes("evil"), evil.url());
  await go(evil, "/api/auth/callback/google?code=x&state=y"); check("a made-up answer gets the sign-in page", evil.url().startsWith(SITE), evil.url());
  check("no page asked another site for anything", outside.length === 0, outside);
  check("the browser had nothing to complain about", problems.length === 0, problems);
} catch (e) { check("the walk broke off", false, String(e)); }
console.log(`${c}: ${passed} of ${ran}`); await browser.close(); await db.end(); process.exit(passed === ran && ran > 50 ? 0 : 1);
