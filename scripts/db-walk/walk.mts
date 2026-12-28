// Temporary: the changed pages in a real browser against a production build whose database breaks off (line.mts).
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt"), { Client } = web("pg");
const load = (p: string) => web(p);
const { translate } = load("./lib/i18n/core.ts"), { sentence, msg } = load("./lib/i18n/errors.ts"), { hashUserPassword } = load("./lib/password.ts"), { newReset } = load("./lib/password-reset.ts");
const ENGINE = process.argv[2] ?? "chromium", SITE = "http://localhost:3000", COOKIE = "authjs.session-token", OLD = "old-password", NEW = "new-password";
const TRY = "和数据库的连接断了，不能确定新密码有没有保存。请用新密码登录试一下；提示密码不正确，就是没有保存，请再设一次。", NOT_YOU = "现在不能登录，是 Allpage 这边出了问题，不是密码不对。请稍后再试。";
const db = new Client({ connectionString: "postgres://walk:walk@127.0.0.1:5432/walk" });
await db.connect();
const line = (how: string) => fetch(`http://127.0.0.1:6544/${how}`);
let failed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 700)); };
const browser = await web("playwright-core")[ENGINE].launch(), hash = await hashUserPassword(OLD);
let n = 0;

for (const lang of ["zh", "en"] as const) for (const width of [1440, 390]) {
  const t = (s: string, p?: object) => translate(lang, s, p) as string, CHECK = sentence(lang, msg("step.unknown")) as string, UNSURE = sentence(lang, msg("save.unknown")) as string;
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
    const shot = async (what: string) => { await page.waitForTimeout(400); const d: Buffer = await page.screenshot({ type: "jpeg", quality: 70 }); appendFileSync("/tmp/shots.txt", d.toString("base64").match(/.{1,4000}/g)!.map((x, i) => `SHOT ${ENGINE}-${width < 700 ? "手机" : "电脑"}-${lang}-${what} ${i} ${x}\n`).join("")); };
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
    await page.locator('input[name="myName"]').fill("Lin Wei");
    await line("drop");
    await page.getByRole("button", { name: t("跳过，个人使用"), exact: true }).click();
    await says(page, UNSURE, "a personal space");
    await line("ok");
    check(`what was typed stays, ${lang}, ${width}`, await page.locator('input[name="myName"]').inputValue() === "Lin Wei");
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
    await says(page, CHECK, "an invitation");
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
  /** Slides with a number and a source, and a free page with two versions, all of this person. */
  const project = async (who: { id: string }, kind: "slides" | "page") => {
    const id = `${kind}-${who.id}`, org = `o-${who.id}`, html = "<!DOCTYPE html><html lang=\"en\"><head><title>Offer</title></head><body><p>Hello</p></body></html>";
    await db.query("insert into decks (id, org_id, owner_id, kind, title, lang, markdown, visibility) values ($1, $2, $3, $4, 'Offer', 'en', $5, 'org')", [id, org, who.id, kind, kind === "slides" ? "# Offer {{v:days}} days\n" : ""]);
    if (kind === "page") {
      for (const v of [1, 2]) await db.query("insert into deck_versions (id, deck_id, version, markdown, html, slides, slide_titles, created_by) values ($1, $2, $3, '', $4, 1, '[\"Offer\"]', $5)", [`${id}-${v}`, id, v, html, who.id]);
      await db.query("update decks set current_version_id = $2 where id = $1", [id, `${id}-2`]);
      return id;
    }
    await db.query("insert into deck_values (deck_id, key, data) values ($1, 'days', $2)", [id, JSON.stringify({ key: "days", label: "Days", value: 30, unit: "" })]);
    await db.query("insert into knowledge_files (id, org_id, name, kind, purpose, uploaded_by) values ($1, $2, 'prices.csv', 'csv', 'report', $3)", [`f-${id}`, org, who.id]);
    await db.query("insert into deck_sources (deck_id, file_id) values ($1, $2)", [id, `f-${id}`]);
    return id;
  };
  const one = async (sql: string, values: unknown[]) => Object.values((await db.query(sql, values)).rows[0] ?? {})[0];
  const phone = width < 700;
  const tools = async (page: any, panel: string) => { if (phone) await page.getByRole("button", { name: t("工具"), exact: true }).click(); await page.getByRole("button", { name: t(panel === "高级" ? "高级@panel" : panel), exact: true }).first().click(); };
  const pagesPane = async (page: any) => { if (phone) await page.getByRole("banner").getByRole("button", { name: t("页面"), exact: true }).click(); };
  /** On a phone the notes are behind the open drawer. */
  const away = async (page: any) => { if (phone) await page.keyboard.press("Escape"); };
  const DENIES = lang === "zh" ? /(?<!有)没有(保存|存上|移除|删)|失败|还没保存/ : /not saved|could ?n[o']t|not removed/i;
  /** Nothing in sight says that it was not done, beside the sentence that nobody knows. */
  const denies = async (page: any, what: string) => { const text: string = await page.locator("body").innerText(); check(`${what}, ${lang}, ${width}: nothing says it was not done`, !DENIES.test(text), DENIES.exec(text)?.[0] + " in " + text.slice(0, 500)); };

  await step("数字", true, true, async (page, who, shot) => {
    const id = await project(who, "slides"), value = () => one("select data->>'value' from deck_values where deck_id = $1", [id]);
    await go(page, `/slides/${id}`);
    await pagesPane(page);
    await page.getByRole("button", { name: /Offer 30 days/ }).first().click();
    await tools(page, "数据");
    const box = page.getByLabel("Days", { exact: true });
    await box.fill("45");
    await line("cut");
    await box.press("Enter");
    await says(page, UNSURE, "a number");
    await line("ok");
    check(`the number is saved, ${lang}, ${width}`, await value() === "45", await value());
    await denies(page, "a number");
    await shot("9-数字说不准");
    await box.press("Enter").catch(() => {});
    await box.focus(); await box.blur();
    await page.getByText(UNSURE).waitFor({ state: "detached" });
    await box.fill("60");
    // the server does it, and the browser never hears: its connection is lost, or the host gives up
    await page.route("**/slides/**", async (route: any) => { if (route.request().method() !== "POST") return route.continue(); await route.fetch().catch(() => {}); await route.abort(); });
    await box.press("Enter");
    await says(page, UNSURE, "a number whose answer the browser never got");
    check(`that number is saved too, ${lang}, ${width}`, await value() === "60", await value());
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
  await step("素材", true, true, async (page, who, shot) => {
    const id = await project(who, "slides");
    await go(page, `/slides/${id}`);
    await pagesPane(page);
    page.on("dialog", async (d: any) => { await line("cut"); await d.accept(); });
    await page.getByRole("button", { name: t("移除「{file}」", { file: "prices.csv" }), exact: true }).click();
    await says(page, CHECK, "a file");
    await line("ok");
    check(`the file is gone, ${lang}, ${width}`, await one("select count(*)::int from deck_sources where deck_id = $1", [id]) === 0);
    await denies(page, "a file");
    await shot("10-移除素材说不准");
    await page.reload({ waitUntil: "networkidle" });
    check(`refreshing shows it, ${lang}, ${width}`, await page.getByText("prices.csv").count() === 0);
  });
  await step("自己写", true, true, async (page, who, shot) => {
    const id = await project(who, "slides"), md = () => one("select markdown from decks where id = $1", [id]);
    await go(page, `/slides/${id}`);
    await tools(page, "高级");
    const box = page.locator("textarea:visible").first();
    await line("cutwrite");
    await box.fill("# My cover");
    await away(page);
    await says(page, sentence(lang, msg("form.unanswered")), "the text of slides");
    await line("ok");
    check(`the text is saved, ${lang}, ${width}`, String(await md()).trim() === "# My cover", await md());
    await denies(page, "the text of slides");
    await shot("11-自己写的字说不准");
    await page.getByRole("button", { name: t("再保存一次"), exact: true }).last().click();
    await page.getByText(sentence(lang, msg("form.unanswered"))).waitFor({ state: "detached" });
    if (phone) await tools(page, "高级");
    await db.query("update decks set markdown = '# Their cover\n', updated_at = now() where id = $1", [id]);
    await box.fill("# My other cover");
    await away(page);
    const mine = page.getByRole("button", { name: t("用我的"), exact: true });
    await mine.waitFor();
    await line("cut");
    await mine.click();
    await says(page, UNSURE, "one of two texts");
    await line("ok");
    await denies(page, "one of two texts");
    await shot("12-两份选一份说不准");
    await mine.click();
    await mine.waitFor({ state: "detached" });
    check(`one version keeps the other text, ${lang}, ${width}`, await one("select count(*)::int from deck_versions where deck_id = $1", [id]) === 1 && String(await md()).trim() === "# My other cover");
  });
  await step("分享", true, true, async (page, who, shot) => {
    const id = await project(who, "slides");
    await go(page, `/slides/${id}?tab=share`);
    const f = page.locator("dialog[open]"), choice = f.getByRole("radio", { name: t("私密"), exact: true });
    await choice.waitFor();
    await line("cutwrite");
    await choice.click();
    await f.getByText(CHECK).waitFor();
    await line("ok");
    await f.getByText(CHECK).scrollIntoViewIfNeeded();
    check(`the choice is saved, ${lang}, ${width}`, await one("select visibility from decks where id = $1", [id]) === "private");
    await denies(page, "sharing");
    await shot("13-分享说不准");
  });
  await step("令牌", true, true, async (page, who, shot) => {
    await go(page, "/settings/account");
    await page.locator("#token-name").fill("laptop");
    await line("cut");
    await page.getByRole("button", { name: t("生成"), exact: true }).click();
    const words = page.getByText(sentence(lang, msg("token.unknown")));
    await words.waitFor(); await line("ok"); await words.scrollIntoViewIfNeeded();
    await shot("14-令牌说不准");
    await page.reload({ waitUntil: "networkidle" });
    check(`it is in the list to be revoked, ${lang}, ${width}`, await page.getByText("laptop").count() === 1);
  });
  await step("新建", true, true, async (page, who, shot) => {
    await go(page, "/home?new=page");
    const f = page.locator("dialog[open]"), made = () => one("select count(*)::int from decks where owner_id = $1", [who.id]);
    await f.locator("input[required]").fill("Spring fair");
    await line("cut");
    await f.locator('button[type="submit"]').click();
    await says(page, UNSURE, "a new project");
    await line("ok");
    check(`the name stays and it is there, ${lang}, ${width}`, await f.locator("input[required]").inputValue() === "Spring fair" && await made() === 1);
    await denies(page, "a new project");
    await shot("15-新建工程说不准");
  });
  await step("回退和删除", true, true, async (page, who, shot) => {
    const id = await project(who, "page"), told: string[] = [];
    page.on("dialog", async (d: any) => { told.push(d.message()); if (d.type() === "confirm") await line("cut"); await d.accept(); });
    await go(page, `/pages/${id}`);
    await page.getByRole("button", { name: t("更多"), exact: true }).click();
    await page.getByRole("menuitem", { name: t("版本"), exact: true }).click();
    await line("cut");
    await page.getByRole("button", { name: t("回退到这版"), exact: true }).first().click();
    await says(page, CHECK, "going back");
    await line("ok");
    await denies(page, "going back");
    await shot("16-回退版本说不准");
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: t("更多"), exact: true }).click();
    await page.getByRole("menuitem", { name: t("删除"), exact: true }).click();
    for (const end = Date.now() + 12_000; told.length < 2 && Date.now() < end;) await page.waitForTimeout(100);
    await line("ok");
    check(`deleting: nobody knows, ${lang}, ${width}`, told.at(-1) === CHECK && await one("select count(*)::int from decks where id = $1", [id]) === 0, told);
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
