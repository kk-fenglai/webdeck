// Temporary: the settings say what they do, in a real browser against a production build.   walk.mts <browser> before | after
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { translate } from "../../apps/web/lib/i18n/core";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", engine = process.argv[2], after = process.argv[3] === "after";
let prefetch = 0, ran = 0, passed = 0, broke = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { if (!after) return; ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${engine}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
type Lang = "zh" | "en";
const browser = await web("playwright-core")[engine].launch();

async function open(user: string, lang: Lang, width: number, cookies: Record<string, string> = { lang }) {
  const phone = width < 700;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, colorScheme: "light", locale: lang === "zh" ? "zh-CN" : "en-US", timezoneId: "Asia/Shanghai", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  const session = await encode({ token: { sub: user }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  await context.addCookies(Object.entries({ tz: "Asia/Shanghai", [COOKIE]: session, ...cookies }).map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on("pageerror", (e: any) => { if (/_rsc=.*access control checks/.test(String(e))) prefetch++; else if (after) check(`no error in the page: ${String(e).slice(0, 200)}`, false); });
  return { context, page };
}
async function step(name: string, who: "admin" | "rep", lang: Lang, width: number, run: (page: any, shot: (n: string, at?: any) => Promise<void>, t: (s: string, v?: any) => string) => Promise<void>) {
  const { context, page } = await open(`${who}-${engine}-${lang}-${width}`, lang, width);
  const shot = async (n: string, at?: any) => {
    if (engine !== "chromium") return;
    if (at) await at.evaluate((el: Element) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(700);
    const data: Buffer = await page.screenshot({ type: "jpeg", quality: 72 });
    const file = `${after ? "改后" : "改前"}-${width < 700 ? "手机" : "电脑"}-${lang === "zh" ? "中文" : "英文"}-${who === "admin" ? "管理员" : "业务员"}-${n}`;
    appendFileSync(`/tmp/shots-${engine}.txt`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${file} ${i} ${d}\n`).join(""));
  };
  if (!["设置", "个人账号", "部门"].includes(name)) { await context.close(); return; }
  try { await run(page, shot, (s, v) => translate(lang, s, v)); }
  catch (e) { if (after) broke++; console.log(`${after ? "FAIL" : "note"} ${engine}: ${name} ${who} ${lang} ${width} broke off`, String((e as Error).stack ?? e).slice(0, 900)); await shot(`断在-${name}`).catch(() => {}); }
  await context.close();
}
const go = async (page: any, path: string) => { await page.goto(SITE + path, { waitUntil: "load" }); };
const text = (page: any) => page.evaluate(() => document.body.innerText) as Promise<string>;
/** What a form says after a save: its notices, and those that stand below the whole form. */
const saysOf = (form: any) => form.evaluate((f: Element) => { const of = (role: string) => [...f.querySelectorAll(`[role="${role}"]`)].map((n) => n.textContent); return { alerts: of("alert"), status: of("status"), below: [...f.children].filter((n) => n.getAttribute("role") === "alert").length }; });
const savedOnly = async (what: string, form: any, said: string) => { const s = await saysOf(form); check(`${what}: says that it is saved, and nothing else`, !s.alerts.length && s.status.length === 1 && s.status[0] === said, s); };
const wide = (page: any) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("main")].every((m) => m.scrollWidth <= m.clientWidth));
const GONE = { zh: ["网站", "默认语言", "职位（英文）", "协作者只能是公司内部成员"], en: ["Website", "Default language", "Job title", "Collaborators must be company members"] };

for (const lang of ["zh", "en"] as const) await Promise.all([1440, 390].map(async (width) => {
  const at = `${width}, ${lang}`, deck = `/slides/deck-${engine}-${lang}-${width}`;
  const gone = async (page: any, where: string) => { const s = await text(page); check(`${at}: ${where}: the four settings are gone`, !GONE[lang].some((g) => s.includes(g)), s); const w = await wide(page); if (!w) console.log(`note ${engine}, ${process.argv[3]}: ${at}: ${where} goes sideways`); check(`${at}: ${where}: nothing sideways`, w); };

  await step("设置", "admin", lang, width, async (page, shot, t) => {
    await go(page, "/settings");
    const f = (name: string) => page.locator(`input[name="${name}"]`), form = page.locator("form", { has: f("companyName") });
    await f("companyName").waitFor();
    await gone(page, "settings, admin");
    await shot("1-设置", f("primary"));
    const save = async () => { await form.getByRole("button", { name: t("保存"), exact: true }).click(); await page.waitForTimeout(300); await page.waitForFunction(() => !document.querySelector('form button[aria-busy="true"]')); await form.locator('[role="alert"], [role="status"]').first().waitFor(); };
    const beside = (name: string) => page.evaluate((n: string) => { const i = document.querySelector(`input[name="${n}"]`)!, a = i.nextElementSibling, b = a?.getBoundingClientRect(), r = i.getBoundingClientRect(); return { said: a?.getAttribute("role") === "alert" ? a.textContent : null, gap: b ? b.top - r.bottom : null, seen: !!b && b.top >= 0 && b.bottom <= innerHeight, alerts: document.querySelectorAll('form [role="alert"]').length }; }, name);
    await f("name").fill("");
    await f("companyName").fill("Sample GmbH");
    await f("repeatNotifyMinutes").fill("0");
    await save();
    await shot("2-公司名称空着", f("name"));
    if (!after) { await shot("3-提醒合并填0", f("repeatNotifyMinutes")); return; }
    let b = await beside("name");
    check(`${at}: an empty company name is refused right below its field, in sight`, b.said === (lang === "zh" ? "请填写公司名称" : "Enter the company name") && b.gap! >= 0 && b.gap! < 12 && b.seen && b.alerts === 1, b);
    let below = await saysOf(form);
    check(`${at}: the company name: said once, not below the form`, below.alerts.length === 1 && below.below === 0 && !below.status.length, below);
    check(`${at}: what else was typed is still there`, await f("companyName").inputValue() === "Sample GmbH" && await f("repeatNotifyMinutes").inputValue() === "0");
    await f("name").fill("示例公司二");
    for (const typed of ["", "-1", "abc"]) {
      await f("repeatNotifyMinutes").fill(typed);
      await save();
      b = await beside("repeatNotifyMinutes");
      check(`${at}: "${typed}" minutes are refused right below the field`, b.said === (lang === "zh" ? "请填写分钟数，0 或更大" : "Enter a number of minutes, 0 or more") && b.gap! >= 0 && b.gap! < 12 && b.seen && b.alerts === 1 && await f("repeatNotifyMinutes").inputValue() === typed, b);
      below = await saysOf(form);
      check(`${at}: "${typed}" minutes: said once, not below the form, and the rest is still there`, below.alerts.length === 1 && below.below === 0 && !below.status.length && await f("name").inputValue() === "示例公司二" && await f("companyName").inputValue() === "Sample GmbH", below);
    }
    await shot("3-提醒合并不是数字", f("repeatNotifyMinutes"));
    await go(page, "/settings");
    check(`${at}: nothing was saved by the refused tries`, await f("name").inputValue() === "示例公司" && await f("companyName").inputValue() === "Sample Co" && await f("repeatNotifyMinutes").inputValue() === "60");
    await f("repeatNotifyMinutes").fill("0");
    await save();
    check(`${at}: 0 is saved and says so`, (await form.locator('[role="status"]').textContent()) === t("已保存。") && !(await form.locator('[role="alert"]').count()));
    await savedOnly(`${at}: settings`, form, t("已保存。"));
    await shot("4-提醒合并填0", f("repeatNotifyMinutes"));
    await go(page, "/settings");
    check(`${at}: 0 is there after loading again`, await f("repeatNotifyMinutes").inputValue() === "0");
  });

  await step("设置", "rep", lang, width, async (page, shot) => {
    await go(page, "/settings");
    await page.locator('input[name="companyName"]').waitFor();
    await gone(page, "settings, rep");
    check(`${at}: a rep cannot change the company`, await page.locator('input[name="repeatNotifyMinutes"]').isDisabled());
    await shot("1-设置", page.locator('input[name="primary"]'));
  });

  for (const who of ["admin", "rep"] as const) await step("个人账号", who, lang, width, async (page, shot, t) => {
    await go(page, "/settings/account");
    await page.locator('select[name="lang"]').waitFor();
    await gone(page, `account, ${who}`);
    await shot("5-个人账号");
    if (!after) return;
    await page.getByRole("button", { name: t("编辑"), exact: true }).first().click();
    const input = page.locator('dialog[open] input[name="name"]');
    await input.fill(`新名字 ${who}`);
    await page.locator("dialog[open]").getByRole("button", { name: t("保存"), exact: true }).click();
    await page.locator('dialog[open] [role="status"]').waitFor();
    await savedOnly(`${at}: ${who}: the name`, page.locator("dialog[open] form", { has: input }), t("已保存。"));
    await shot("14-名字已保存");
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000);
    await go(page, "/settings/account");
    check(`${at}: ${who}: the name is saved`, (await text(page)).includes(`新名字 ${who}`));
  });

  await step("部门", "admin", lang, width, async (page, shot, t) => {
    await go(page, "/settings/departments");
    const level = page.locator('select[name="defaultMemberLevel"]'), box = (n: string) => page.locator(`input[name="${n}"]`);
    await level.waitFor();
    await gone(page, "departments");
    await shot("6-部门-公司默认设置");
    await shot("7-部门-空间安全设置", level);
    if (!after) return;
    const all = await text(page);
    for (const s of [t("部门负责人可以管理可见范围是「{name}」的汇报。", { name: t("继承部门空间") }), t("对外分享：公司和部门都允许才行。"), t("下载：部门不允许时，只有可管理的人能下载；允许时，按公司的设置。"), t("水印：公司或部门有一处打开就显示。")]) check(`${at}: departments: ${s}`, all.includes(s));
    const out = () => page.evaluate(() => [...document.querySelectorAll("article")].flatMap((card) => { const edge = card.getBoundingClientRect().right; return [...card.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().width && el.getBoundingClientRect().right > edge + 0.5).map((el) => `${el.tagName} ${(el.textContent ?? "").slice(0, 40)}`); }));
    const inside = async (what: string) => { const o = await out(); check(`${at}: departments: ${what}: nothing sideways, nothing outside its card`, await wide(page) && !o.length, o); };
    await inside("one department");
    const note = () => page.locator("p").filter({ hasText: lang === "zh" ? /^能(看|改)/ : /^Can (view|edit)/ }).allTextContents();
    const says = async (what: string, s: string) => { const n = await note(); check(`${at}: departments: ${what}: ${t(s)}`, n.length === 1 && n[0] === t(s), n); };
    await says("view", "能看，不能改。");
    await level.selectOption("download"); await says("download", "能看，也能复制、下载、打印。");
    await level.selectOption("edit"); await says("edit", "能改内容，也能复制、下载、打印。");
    await level.selectOption("manage"); await says("manage", "能改内容和权限，也能对外分享。");
    await box("allowExternalShare").uncheck(); await says("manage, no sharing", "能改内容和权限。");
    await box("allowDownload").uncheck(); await level.selectOption("edit"); await says("edit, no downloads", "能改内容，不能下载。");
    await level.selectOption("download"); await says("download, no downloads", "能看，不能改。现在的设置不允许这一级下载。");
    await shot("8-部门-不允许下载", level);
    await box("allowDownload").check(); await says("download again", "能看，也能复制、下载、打印。");
    await page.locator('select[name="download"]').selectOption("edit");
    await page.locator("form", { has: page.locator('select[name="download"]') }).getByRole("button", { name: t("保存"), exact: true }).click();
    await page.locator('form [role="status"]').first().waitFor();
    await savedOnly(`${at}: departments, the company's defaults`, page.locator("form", { has: page.locator('select[name="download"]') }), t("已保存。"));
    const space = page.locator("form", { has: level });
    await space.getByRole("button", { name: t("保存"), exact: true }).click();
    await space.locator('[role="status"], [role="alert"]').first().waitFor();
    await savedOnly(`${at}: departments, a department's settings`, space, t("已保存。"));
    await shot("15-部门-已保存", level);
    await page.waitForTimeout(800);
    await says("after the company lets only editors download", "能看，不能改。现在的设置不允许这一级下载。");
    await inside("one department, the longest sentence");
    for (const name of ["市场部", "售后服务部"]) {
      await page.locator('input[name="name"]').first().fill(name);
      await page.getByRole("button", { name: t("添加部门"), exact: true }).click();
      await page.waitForFunction((n: string) => [...document.querySelectorAll("article input")].some((i) => (i as HTMLInputElement).value === n), name);
    }
    await go(page, "/settings/departments");
    await level.nth(2).waitFor();
    const lines = (await text(page)).split("\n").map((l) => l.trim()), four = [t("部门负责人可以管理可见范围是「{name}」的汇报。", { name: t("继承部门空间") }), t("对外分享：公司和部门都允许才行。"), t("下载：部门不允许时，只有可管理的人能下载；允许时，按公司的设置。"), t("水印：公司或部门有一处打开就显示。")];
    check(`${at}: three departments: the four sentences once, a sentence for the level in each card`, four.every((f) => lines.filter((l) => l === f).length === 1) && (await note()).length === 3, lines);
    await inside("three departments");
    if (width === 390) {
      const grids = (on: boolean) => page.evaluate((o: boolean) => document.querySelectorAll("article .grid").forEach((g) => g.classList.toggle("grid-cols-1", o)), on);
      await grids(false);
      const w = await wide(page), o = await out();
      console.log(`note ${engine}: ${at}: without the fix: page fits ${w}, outside the card ${JSON.stringify(o).slice(0, 300)}`);
      check(`${at}: departments: without the fix this walk would fail`, !w || o.length > 0);
      await grids(true);
    }
    await page.locator("main ul", { hasText: four[1] }).first().evaluate((el: Element) => el.scrollIntoView({ block: "start" }));
    await page.mouse.wheel(0, -160).catch(() => {});
    await shot("13-三个部门");
  });

  for (const who of ["admin", "rep"] as const) await step("分享和发布", who, lang, width, async (page, shot, t) => {
    await go(page, deck);
    await page.getByRole("button", { name: t("更多"), exact: true }).waitFor();
    if (width < 700) { await page.getByRole("button", { name: t("更多"), exact: true }).click(); await page.getByRole("menuitem", { name: t("分享"), exact: true }).click(); }
    else await page.getByRole("button", { name: t("分享"), exact: true }).click();
    const w = page.locator("dialog[open]"), level = w.getByLabel(t("等级"), { exact: true }).first();
    await level.waitFor();
    await w.getByText(t("加载中…")).waitFor({ state: "detached" });
    await shot("9-分享窗口");
    if (after) {
      const notes = () => w.locator("p").filter({ hasText: lang === "zh" ? /^能(看|改)/ : /^Can (view|edit)/ }).allTextContents();
      // the company lets only editors download by now
      for (const [l, s] of [["view", "能看，不能改。"], ["download", "能看，不能改。现在的设置不允许这一级下载。"], ["edit", "能改内容，也能复制、下载、打印。"], ["manage", "能改内容和权限，也能对外分享。"]]) {
        await level.selectOption(l);
        const n = await notes();
        check(`${at}: ${who}: share window: ${l}: ${t(s)}`, n.length === 1 && n[0] === t(s), n);
        if (l === "download") await shot("10-分享窗口-下载不允许");
      }
      check(`${at}: ${who}: share window: nothing sideways`, await w.evaluate((d: Element) => d.scrollWidth <= d.clientWidth));
    }
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: new RegExp(`^(${["发布", "发布更新", "发布设置"].map((s) => t(s)).join("|")})$`) }).first().click();
    const line = w.getByText(lang === "zh" ? /重复打开按/ : /Repeat opens are merged/);
    await line.waitFor();
    check(`${at}: ${who}: publish window names the setting`, (await line.textContent()) === t("重复打开按「设置 → {name}」合并。", { name: t("重复打开提醒合并（分钟）") }), await line.textContent());
    await shot("11-发布窗口", line);
  });

  if (after) await step("语言", "rep", lang, width, async (page, shot, t) => {
    const user = `rep-${engine}-${lang}-${width}`, other: Lang = lang === "zh" ? "en" : "zh", name = (l: Lang) => (l === "zh" ? "中文" : "EN");
    const fresh = async (cookies: Record<string, string> = {}) => { const o = await open(user, lang, width, cookies); await go(o.page, "/home"); await o.page.locator("h1").waitFor(); const l = await o.page.evaluate(() => document.documentElement.lang); await o.context.close(); return l === "en" ? "en" : "zh"; };
    const choose = (p: any, l: Lang) => p.locator("header .lang, .lang").getByRole("button", { name: name(l), exact: true }).first().click();
    const isIn = (p: any, l: Lang) => p.locator("h1", { hasText: translate(l, "设置") }).waitFor();
    check(`${at}: a browser that never chose starts in its own language`, await fresh() === lang);
    await go(page, "/guides/one-sentence");
    await choose(page, other);
    await page.waitForTimeout(1200);
    check(`${at}: a choice on a guide stays on this device`, await fresh() === lang);
    await page.context().addCookies([{ name: "lang", value: lang, url: SITE }]);
    await go(page, "/settings");
    await isIn(page, lang);
    await page.route("**/settings", (r: any) => (r.request().method() === "POST" ? r.abort() : r.continue()));
    await choose(page, other);
    await isIn(page, other);
    await page.waitForTimeout(800);
    check(`${at}: with the account out of reach the page still switches, and no error shows`, !/error|出错|went wrong/i.test(await text(page)), await text(page));
    check(`${at}: and the account has nothing`, await fresh() === lang);
    await page.unroute("**/settings");
    await choose(page, lang); await isIn(page, lang);
    const kept = page.waitForResponse((r: any) => r.request().method() === "POST" && r.url().endsWith("/settings"));
    await choose(page, other); await isIn(page, other); await kept; await page.waitForTimeout(800);
    check(`${at}: signing in on a browser that never chose: the language of the switch`, await fresh() === other);
    check(`${at}: a browser with a choice of its own keeps it`, await fresh({ lang }) === lang);
    await go(page, "/home");
    await shot("12-切换语言后");
  });
}));
await browser.close();
console.log(`note ${engine}, ${process.argv[3]}: prefetches the browser broke off when a page was left: ${prefetch}`);
console.log(`checks (${engine}, ${process.argv[3]}): ran ${ran}, passed ${passed}, broke off ${broke}`);
process.exit(ran === passed && !broke ? 0 : 1);
