// Temporary: the changed pages in a real browser against a production build whose database breaks off (line.mts).
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt"), { Client } = web("pg");
const load = (p: string) => web(p);
const { translate } = load("./lib/i18n/core.ts"), { sentence, msg } = load("./lib/i18n/errors.ts"), { hashUserPassword } = load("./lib/password.ts"), { newReset } = load("./lib/password-reset.ts");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", OLD = "old-password", NEW = "new-password";
const TRY = "和数据库的连接断了，不能确定新密码有没有保存。请用新密码登录试一下；提示密码不正确，就是没有保存，请再设一次。", NOT_YOU = "现在不能登录，是 Allpage 这边出了问题，不是密码不对。请稍后再试。";
const db = new Client({ connectionString: "postgres://walk:walk@127.0.0.1:5432/walk" });
await db.connect();
const line = (how: string) => fetch(`http://127.0.0.1:6544/${how}`);
let failed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 700)); };
const browser = await web("playwright-core").chromium.launch(), hash = await hashUserPassword(OLD);
let n = 0;

for (const lang of ["zh", "en"] as const) for (const width of [1440, 390]) {
  const t = (s: string) => translate(lang, s) as string, UNSURE = sentence(lang, msg("save.unknown")) as string;
  const step = async (name: string, signedIn: boolean, company: boolean, run: (page: any, who: { id: string; email: string }, shot: (n: string) => Promise<void>, context: any) => Promise<void>, cookies: Record<string, string> = { lang }) => {
    await line("ok");
    const id = `u${++n}`, email = `${id}@example.com`, at = `${name}, ${lang}, ${width}`;
    await db.query(`insert into users (id, name, email, password_hash, email_verified) values ($1, 'Lin', $2, $3, now())`, [id, email, hash]);
    if (company) { await db.query("insert into orgs (id, name, slug) values ($1, 'Kaiyue', $1)", [`o-${id}`]); await db.query("insert into members (id, org_id, user_id, role) values ($1, $2, $3, 'admin')", [`m-${id}`, `o-${id}`, id]); }
    const context = await browser.newContext({ viewport: { width, height: width < 700 ? 844 : 900 }, deviceScaleFactor: width < 700 ? 2 : 1, locale: lang === "zh" ? "zh-CN" : "en-US" });
    const jar: Record<string, string> = { ...cookies, ...(signedIn ? { [COOKIE]: await encode({ token: { sub: id }, secret: process.env.AUTH_SECRET!, salt: COOKIE }) } : {}) };
    if (Object.keys(jar).length) await context.addCookies(Object.entries(jar).map(([k, value]) => ({ name: k, value, url: SITE })));
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    const shot = async (what: string) => { await page.waitForTimeout(400); const d: Buffer = await page.screenshot({ type: "jpeg", quality: 70 }); appendFileSync("/tmp/shots.txt", d.toString("base64").match(/.{1,4000}/g)!.map((x, i) => `SHOT ${width < 700 ? "手机" : "电脑"}-${lang}-${what} ${i} ${x}\n`).join("")); };
    try { await run(page, { id, email }, shot, context); const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth); check(`${at}: nothing runs off the side`, !wide); }
    catch (e) { check(`${at} broke off`, false, String(e).slice(0, 600)); await shot(`断在-${name}`).catch(() => {}); }
    await line("ok");
    await context.close();
  };
  const go = (page: any, path: string) => page.goto(SITE + path, { waitUntil: "networkidle" });
  const says = async (page: any, words: string, what: string) => { await page.getByText(words, { exact: false }).first().waitFor(); const box = await page.getByText(words).first().boundingBox(); check(`${what}, ${lang}, ${width}: said, and in sight`, !!box && box.y >= 0 && box.y < 900, box); };
  const signInWith = async (page: any, email: string, password: string) => { await page.locator('input[name="email"]').fill(email); await page.locator('input[name="password"]').fill(password); await page.getByRole("button", { name: t("登录"), exact: true }).click(); };

  await step("登录", false, true, async (page, who, shot) => {
    await go(page, "/login");
    await line("refuse");
    await signInWith(page, who.email, OLD);
    await says(page, t(NOT_YOU), "sign-in without a database");
    check(`the address stays, ${lang}, ${width}`, await page.locator('input[name="email"]').inputValue() === who.email);
    await shot("1-数据库不通时登录");
  });
  await step("改密码", true, true, async (page, who, shot) => {
    await go(page, "/settings/account");
    await page.getByRole("button", { name: t("修改"), exact: true }).last().click();
    const f = page.locator("dialog[open]");
    await f.locator('input[name="current"]').fill(OLD); await f.locator('input[name="password"]').fill(NEW); await f.locator('input[name="confirm"]').fill(NEW);
    await line("cut");
    await f.getByRole("button", { name: t("修改密码"), exact: true }).click();
    await says(page, t(TRY), "a changed password");
    await line("ok");
    await shot("2-改密码说不准");
    await signInWith(page, who.email, NEW);
    await page.waitForURL("**/settings/account*");
    check(`the new password works and leads back, ${lang}, ${width}`, true);
  });
  await step("重设密码", false, true, async (page, who, shot) => {
    await go(page, `/login?mode=reset&token=${await newReset(who.email)}`);
    await page.locator('input[name="password"]').fill(NEW); await page.locator('input[name="confirm"]').fill(NEW);
    await line("drop");
    await page.getByRole("button", { name: t("保存并登录"), exact: true }).click();
    await says(page, t(TRY), "a reset password");
    await line("ok");
    await shot("3-重设密码说不准");
    await signInWith(page, who.email, NEW);
    await says(page, t("邮箱或密码不正确。"), "it was not saved, and signing in shows it");
  });
  await step("建公司", true, false, async (page, _, shot) => {
    await go(page, "/onboarding");
    await page.locator('input[name="name"]').fill("Kaiyue"); await page.locator('input[name="companyName"]').fill("Kaiyue Ltd");
    await line("cut");
    await page.getByRole("button", { name: t("创建并进入"), exact: true }).click();
    await says(page, UNSURE, "a company");
    check(`what was typed stays, ${lang}, ${width}`, await page.locator('input[name="name"]').inputValue() === "Kaiyue" && await page.locator('input[name="companyName"]').inputValue() === "Kaiyue Ltd");
    await line("ok");
    await shot("4-建公司说不准");
    await page.reload({ waitUntil: "networkidle" });
    check(`refreshing leads into the company, ${lang}, ${width}`, new URL(page.url()).pathname === "/home", page.url());
  });
  await step("跳过", true, false, async (page, who, shot) => {
    await go(page, "/onboarding");
    await line("drop");
    await page.getByRole("button", { name: t("跳过，个人使用"), exact: true }).click();
    await says(page, UNSURE, "a personal space");
    await line("ok");
    await shot("5-个人空间说不准");
    await page.getByRole("button", { name: t("跳过，个人使用"), exact: true }).click();
    await page.waitForURL("**/home*");
    check(`one space, ${lang}, ${width}`, (await db.query("select 1 from members where user_id = $1", [who.id])).rowCount === 1);
  });
  await step("邀请", true, false, async (page, who, shot) => {
    await db.query("insert into orgs (id, name, slug) values ($1, 'Kaiyue', $1)", [`t-${who.id}`]);
    await db.query("insert into invites (id, org_id, email, role, token) values ($1, $2, $3, 'rep', $1)", [`i-${who.id}`, `t-${who.id}`, who.email]);
    await go(page, `/onboarding?invite=i-${who.id}`);
    await line("drop");
    await page.getByRole("button", { name: t("加入"), exact: true }).click();
    await says(page, UNSURE, "an invitation");
    await line("ok");
    await shot("6-接受邀请说不准");
    await page.getByRole("button", { name: t("加入"), exact: true }).click();
    await page.waitForURL("**/home*");
  });
  await step("表单", true, true, async (page, _, shot) => {
    await go(page, "/settings/account");
    await page.getByRole("button", { name: t("编辑"), exact: true }).first().click();
    const f = page.locator("dialog[open]");
    await f.locator('input[name="name"]').fill("Lin Wei");
    await line("cut");
    await f.getByRole("button", { name: t("保存"), exact: true }).click();
    await says(page, UNSURE, "a form");
    check(`what was typed stays in the form, ${lang}, ${width}`, await f.locator('input[name="name"]').inputValue() === "Lin Wei");
    await line("ok");
    await shot("7-表单说不准");
  });
  await step("语言", true, true, async (page, _, shot) => {
    await line("refuse");
    const answer = await page.goto(`${SITE}/guides/knowledge-base`, { waitUntil: "load" });
    check(`a page without an account opens in the browser's language, ${lang}, ${width}`, answer.status() === 200 && (await page.locator("html").getAttribute("lang"))!.startsWith(lang), [answer.status(), await page.locator("html").getAttribute("lang")]);
    await shot("8-语言查不到");
    await page.goto(`${SITE}/home`, { waitUntil: "load" });
    check(`a page with an account does not lead to the sign-in page, ${lang}, ${width}`, new URL(page.url()).pathname === "/home", page.url());
  }, {});
}
await browser.close();
process.exit(failed ? 1 : 0);
