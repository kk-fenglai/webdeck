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
  await says(lin, "an address that has an account: how to go on", lang === "zh" ? "请输入密码，点你以前用的那个按钮" : "Enter your password, choose the button you used before"); await shot(lin, "other-way");
  check("nobody is signed in", !(await lin.context().cookies()).some((x: any) => x.name === "authjs.session-token"));
  await lin.locator('input[name="email"]').fill(mine); await lin.locator('input[name="password"]').fill("walk-password");
  await button(lin, t("登录")).click(); await lin.waitForURL("**/settings/account");
  check("signing in the old way leads to where it is added", true); await lin.waitForLoadState("networkidle"); await shot(lin, "account-none");
  await row(lin, "Google").getByRole("button").click(); await shot(lin, "dialog-bind");
  await lin.locator('dialog input[name="current"], [role="dialog"] input[name="current"]').first().fill("not-it"); await button(lin, t("绑定 {who}", { who: "Google" })).click();
  await says(lin, "a wrong password is said in the dialog", t("Allpage 的当前密码不正确。")); await shot(lin, "dialog-bind-wrong");
  await lin.locator('[role="dialog"] input[name="current"], dialog input[name="current"]').first().fill("walk-password");
  await through(lin, () => button(lin, t("绑定 {who}", { who: "Google" })).click(), { sub: `w-${c}`, email: mine, name: "Lin", hd: "example.com" });
  check("back on the account page", at(lin) === "/settings/account?saved=linked&by=google", at(lin)); await says(lin, "it says what was linked", t("已绑定 {who}。以后可以直接用它登录。", { who: "Google" }));
  check("Google is linked, Microsoft is not", (await row(lin, "Google").innerText()).includes(t("已绑定")) && (await row(lin, "Microsoft").innerText()).includes(t("未绑定"))); await shot(lin, "account-one");
  const second = await fresh(); await go(second, "/login?next=%2Fsettings%2Faccount");
  await through(second, () => button(second, G).click(), { sub: `w-${c}`, email: `moved-${c}@example.com`, name: "Lin" });
  check("another device signs in with it, under another address there", at(second) === "/settings/account" && (await text(second)).includes(mine), at(second));
  await row(lin, t("登录密码")).getByRole("button").click(); await says(lin, "changing the password names it", t("同时解绑 {who}", { who: "Google" })); await shot(lin, "dialog-password");
  await go(lin, "/settings/account"); await row(lin, "Google").getByRole("button").click(); await shot(lin, "dialog-unbind");
  await lin.locator('[role="dialog"] input[name="current"], dialog input[name="current"]').first().fill("walk-password"); await button(lin, t("解绑 {who}", { who: "Google" })).click();
  await lin.waitForURL("**/settings/account?saved=unlinked&by=google"); await lin.waitForLoadState("networkidle");
  await says(lin, "it says what was unlinked", t("已解绑 {who}。不能再用它登录这个账号。", { who: "Google" })); await shot(lin, "account-unlinked");
  check("taken off, and this device stays", (await row(lin, "Google").innerText()).includes(t("未绑定")));
  await go(second, "/settings/account"); check("the other device has to sign in again", at(second).startsWith("/login"), at(second));

  // adding it, and the note of what the trip was for is lost on the way
  const adds = async (page: any) => { await go(page, "/settings/account"); await row(page, "Google").getByRole("button").click(); await page.locator('[role="dialog"] input[name="current"], dialog input[name="current"]').first().fill("walk-password"); who = { sub: `late-${c}`, email: `late-${c}@example.com`, name: "Late", hd: "example.com" }; await button(page, t("绑定 {who}", { who: "Google" })).click(); await page.locator("#go").waitFor(); };
  const back = async (page: any) => { await page.locator("#go").click(); await page.waitForURL(SITE + "/**"); await page.waitForLoadState("networkidle"); };
  const nobodyNew = async () => (await db.query("select 1 from users where email = $1", [`late-${c}@example.com`])).rowCount === 0;
  await adds(lin);
  const kept = (await lin.context().cookies(SITE + "/api/auth/callback/google")), until = (n: string) => kept.find((x: any) => x.name === n)?.expires ?? 0;
  check("the browser keeps the note longer than the trip", until("webdeck_trip") - until("authjs.state") > 300, kept.map((x: any) => [x.name, x.expires]));
  await lin.context().clearCookies({ name: "webdeck_trip" }); await back(lin);
  check("lost on the way: back on the account page", at(lin) === "/settings/account?link=failed&by=google", at(lin));
  await says(lin, "it says that it was not linked", t("没有绑定 {who}。请再试一次。", { who: "Google" })); await shot(lin, "account-lost");
  check("still the same person, and no new account", (await text(lin)).includes(mine) && await nobodyNew());
  await adds(lin); const since = Date.now(); // and comes back after eleven minutes, at the end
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

  // B: that page can be left alone
  const state = async () => JSON.stringify([(await db.query("select * from users where id = $1", [mu.id])).rows, (await db.query("select * from accounts where user_id = $1", [mu.id])).rows, (await db.query("select * from verification_tokens where identifier = $1", [msMail])).rows]);
  const untouched = await state();
  await mailbox.getByRole("link", { name: t("什么都不改，回登录页用以前的按钮登录") }).click(); await mailbox.waitForURL("**/login*");
  await through(mailbox, () => button(mailbox, M).click(), { sub: oid, email: msMail, name: "Ming" });
  check("the button they used lets them in", (await text(mailbox)).length > 0 && at(mailbox) === "/home", at(mailbox));
  check("and nothing was changed: password, link, sign-ins, the mail link", await state() === untouched);
  await go(ms, "/settings/account"); check("the other device is still signed in", at(ms) === "/settings/account", at(ms));
  // A: a wrong password
  const forgot = await fresh(); await go(forgot, "/login"); await forgot.locator('input[name="email"]').fill(msMail); await forgot.locator('input[name="password"]').fill("not-it"); await button(forgot, t("登录")).click();
  await says(forgot, "a wrong password: the buttons are named", t("邮箱或密码不正确。如果以前用 {who} 登录，请点上面的按钮。", { who: lang === "zh" ? "Google 或 Microsoft" : "Google or Microsoft" })); await shot(forgot, "wrong-password");
  // C: another address made a new account
  const guid = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-${Buffer.from(c.slice(0, 6)).toString("hex").padEnd(12, "0")}`;
  const userOf = async (mail: string) => (await db.query("select id from users where email = $1", [mail])).rows[0]?.id as string | undefined;
  const old = async (page: any) => { await page.locator('input[name="email"]').fill(mine); await page.locator('input[name="password"]').fill("walk-password"); await button(page, t("登录")).click(); await page.waitForURL("**/settings/account"); await page.waitForLoadState("networkidle"); };
  const link = async (page: any, as: Who) => { await row(page, "Microsoft").getByRole("button").click(); await page.locator('[role="dialog"] input[name="current"], dialog input[name="current"]').first().fill("walk-password"); await through(page, () => button(page, t("绑定 {who}", { who: "Microsoft" })).click(), as); };
  const work = `work-${c}@example.com`, asWork = { sub: guid(1), email: work, name: "Lin" }, daniel = await fresh();
  await go(daniel, "/login"); await through(daniel, () => button(daniel, M).click(), asWork);
  await says(daniel, "the page says which address makes an account", t("正在用 {email} 新建账号。", { email: work })); await says(daniel, "and what the way out does", t("会退出登录，并删掉这个还没用过的新账号。")); await shot(daniel, "new-account");
  // another site sends the form for them
  const html = await (await daniel.request.get(`${SITE}/onboarding`)).text(), inForm = html.slice(0, html.indexOf(t("我已经有账号"))).split("<form").pop()!, action = /name="(\$ACTION_ID_\w+)"/.exec(inForm)?.[1];
  check("the form can be sent by itself", !!action, inForm.slice(0, 300));
  const send = (origin: string) => daniel.request.post(`${SITE}/onboarding`, { multipart: { [action ?? "x"]: "", next: "/home" }, headers: { origin }, maxRedirects: 0 });
  await send("https://evil.example").catch(() => null); check("sent by another site: nothing happens", !!(await userOf(work)));
  await daniel.request.get(`${SITE}/onboarding?${action}=&next=/home`); check("opened as an address: nothing happens", !!(await userOf(work)));
  await button(daniel, t("我已经有账号")).click(); await daniel.waitForURL("**/login*"); await daniel.waitForLoadState("networkidle");
  await says(daniel, "back at the sign-in page, with what to do", t("刚才用 {who} 新建的空账号已经删掉。请用以前的办法登录，再到「个人账号」绑定 {who}，以后就能直接用它登录。", { who: "Microsoft" })); await shot(daniel, "have-account");
  check("the empty account is gone", !(await userOf(work)));
  await old(daniel); await link(daniel, asWork); check("and the button is added to the old one at once", at(daniel) === "/settings/account?saved=linked&by=microsoft", at(daniel)); await shot(daniel, "account-two");
  await go(daniel, "/settings/account"); await row(daniel, "Microsoft").getByRole("button").click(); await daniel.locator('[role="dialog"] input[name="current"], dialog input[name="current"]').first().fill("walk-password"); await button(daniel, t("解绑 {who}", { who: "Microsoft" })).click(); await daniel.waitForURL("**saved=unlinked**"); await daniel.waitForLoadState("networkidle");
  // the same request as above from the site itself does it, so it was the other site that was refused
  const control = await fresh(), ctl = `ctl-${c}@example.com`; await go(control, "/login"); await through(control, () => button(control, M).click(), { sub: guid(2), email: ctl, name: "Ctl" });
  await control.request.post(`${SITE}/onboarding`, { multipart: { [action ?? "x"]: "", next: "/home" }, headers: { origin: SITE }, maxRedirects: 0 }).catch(() => null); check("sent by this site: the account goes", !(await userOf(ctl)));
  // on the way to an AI app
  const app = await fresh(); await go(app, connect); await through(app, () => button(app, M).click(), { sub: guid(3), email: `app-${c}@example.com`, name: "App" });
  await button(app, t("我已经有账号")).click(); await app.waitForURL("**/login*"); check("the way to /connect is kept", new URL(app.url()).searchParams.get("next") === connect, at(app));
  // the account is in use already: what the words say to do, step by step
  const used = `used-${c}@example.com`, asUsed = { sub: guid(4), email: used, name: "Lin" }, two = await fresh();
  await go(two, "/login"); await through(two, () => button(two, M).click(), asUsed); await button(two, t("跳过，个人使用")).click(); await two.waitForURL("**/home");
  await two.context().clearCookies({ name: "authjs.session-token" }); await go(two, "/login?next=%2Fsettings%2Faccount"); await old(two); await link(two, asUsed);
  await says(two, "linked elsewhere: what to do", t("这个 {who} 账号已经绑定在另一个 Allpage 账号上，所以没有绑定。要换到这里：先退出，用这个 {who} 账号登录，在「个人账号」按提示解绑它，再回到这个账号绑定。", { who: "Microsoft" })); await shot(two, "account-taken");
  await two.context().clearCookies({ name: "authjs.session-token" }); await go(two, "/login?next=%2Fsettings%2Faccount"); await through(two, () => button(two, M).click(), asUsed);
  await row(two, "Microsoft").getByRole("button").click(); await button(two, t("发送设置链接")).click(); const set = await mailed(used); await go(two, set.replace(SITE, ""));
  for (const n of ["password", "confirm"]) await two.locator(`input[name="${n}"]`).fill("walk-password"); await button(two, t("保存并登录")).click(); await two.waitForURL("**/settings/account*"); await two.waitForLoadState("networkidle");
  check("there it is unlinked", (await row(two, "Microsoft").innerText()).includes(t("未绑定")));
  await two.context().clearCookies({ name: "authjs.session-token" }); await go(two, "/login?next=%2Fsettings%2Faccount"); await old(two); await link(two, asUsed);
  check("and then it is linked here", at(two) === "/settings/account?saved=linked&by=microsoft" && (await text(two)).includes(mine), at(two));
  // things nobody should do
  const evil = await fresh(); await go(evil, "/login?next=https%3A%2F%2Fevil.example%2F");
  await through(evil, () => button(evil, G).click(), { sub: `g-${c}`, email: `new-${c}@example.com`, name: "Wei", hd: "example.com" });
  check("on the way to another site: stays here", evil.url().startsWith(SITE) && !evil.url().includes("evil"), evil.url());
  await go(evil, "/api/auth/callback/google?code=x&state=y"); check("a made-up answer gets the sign-in page", evil.url().startsWith(SITE), evil.url());
  // signing up again with the address of an account that Microsoft made
  const again = await fresh(); await go(again, "/login?mode=register");
  await db.query("insert into users (id, email) values ($1, $2)", [`again-${c}`, `again-${c}@example.com`]);
  await again.locator('input[name="email"]').fill(`again-${c}@example.com`); for (const n of ["password", "confirm"]) await again.locator(`input[name="${n}"]`).fill("walk-password");
  await button(again, t("注册并登录")).click(); await says(again, "signing up again: the button they used comes first", t("这个邮箱已有账号，但还没有密码。请点你以前用的那个按钮登录，或者到登录页点「忘记密码？」，用邮件里的链接设置。")); await shot(again, "register-again");
  await new Promise((r) => setTimeout(r, Math.max(0, 11 * 60_000 - (Date.now() - since))));
  await back(lin); check("back after eleven minutes: added, to the same person", at(lin) === "/settings/account?saved=linked&by=google" && (await text(lin)).includes(mine) && await nobodyNew(), at(lin)); await shot(lin, "account-late");
  check("no page asked another site for anything", outside.length === 0, outside);
  check("the browser had nothing to complain about", problems.length === 0, problems);
} catch (e) { check("the walk broke off", false, String(e)); }
console.log(`${c}: ${passed} of ${ran}`); await browser.close(); await db.end(); process.exit(passed === ran && ran > 80 ? 0 : 1);
