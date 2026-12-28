// Temporary: walk.mts <zh|en>-<desktop|phone>. Charging on (:3000), off (:3001), and main with charging off (:3002), on one database.
import { createRequire } from "node:module";
/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt"), { Client } = web("pg"), { chromium } = web("playwright-core");
const { translate } = web("./lib/i18n/core.ts"), { sentence, msg } = web("./lib/i18n/errors.ts");
const [lang, view] = process.argv[2].split("-") as ["zh" | "en", "desktop" | "phone"], c = `${lang}-${view}`, phone = view === "phone";
const t = (s: string, v?: object) => translate(lang, s, v) as string, COOKIE = "authjs.session-token", ON = 3000, OFF = 3001, OLD = 3002;
const SHORT = sentence(lang, msg("balance.low")) as string, PRICE = t("做一份大概 {from} 到 {to}，含改两次", { from: "$0.50", to: "$1.00" });
const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
let ran = 0, passed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${c}: ${what}`, ok && !more ? "" : JSON.stringify(more)?.slice(0, 900)); };
const browser = await chromium.launch();
async function person(id: string) {
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, hasTouch: phone, isMobile: phone, locale: lang === "zh" ? "zh-CN" : "en-US", reducedMotion: "reduce" });
  const token = await encode({ token: { sub: id, sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  await ctx.addCookies([[COOKIE, token], ["lang", lang], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: "http://localhost:3000" })));
  ctx.setDefaultTimeout(15_000);
  return ctx;
}
const shot = async (page: any, name: string) => { await page.waitForTimeout(300); const d: Buffer = await page.screenshot({ type: "jpeg", quality: 70 }); d.toString("base64").match(/.{1,4000}/g)!.forEach((x, i) => console.log(`SHOT ${name}-${c} ${i} ${x}`)); };
const go = (page: any, path: string, port = ON) => page.goto(`http://localhost:${port}${path}`, { waitUntil: "networkidle" });
const fits = async (page: any, what: string) => check(`${what}: nothing runs off the side`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
const tools = async (page: any) => { if (phone) await page.getByRole("button", { name: t("工具"), exact: true }).click(); };
const add = (id: string, micros: number) => db.query("select post_to_ledger($1, 'topup', $2::bigint, $3, 'walk', $3)", [id, micros, `topup:walk2:${id}`]);
const count = async (id: string) => Number((await db.query("select count(*) n from decks where org_id = $1", [id])).rows[0].n);
const text = (page: any) => page.evaluate(() => document.body.innerText) as Promise<string>;
const part = async (name: string, run: () => Promise<void>) => { try { await run(); } catch (e) { check(`${name} broke off`, false, String(e)); } };

await part("the same as main", async () => {
  const ctx = await person(`rich-${c}`), id = `rich-${c}`, page = await ctx.newPage(), looks: Record<string, [string, Buffer][]> = {};
  const more = async (item: string) => { await page.getByRole("button", { name: t("更多"), exact: true }).click(); await page.getByRole("menuitem", { name: t(item), exact: true }).or(page.getByRole("button", { name: t(item), exact: true })).first().click(); };
  const places: [string, () => Promise<void>][] = [
    ["home", async () => {}], ["settings", async () => {}], ["settings/account", async () => {}], ["pages/import", async () => {}],
    ...["slides-empty", "slides-full", "page-empty", "page-full"].map((d): [string, () => Promise<void>] => [`${d.startsWith("slides") ? "slides" : "pages"}/${d}-${id}`, () => tools(page)]),
    [`slides/slides-full-${id}?versions`, () => more("版本")], [`pages/page-full-${id}?versions`, () => more("版本")], [`slides/slides-full-${id}?languages`, () => more("多语言")],
  ];
  for (const [path, then] of places) {
    for (const port of [OLD, OFF]) {
      await go(page, `/${path.split("?")[0]}`, port); await then(); await page.waitForTimeout(400);
      (looks[path] ??= []).push([await text(page), await page.screenshot()]);
    }
    const [[was, wasPicture], [now, picture]] = looks[path];
    check(`charging off, ${path.replace(id, "…")}: the words are those of main`, was === now && was.length > 20, was === now ? "" : [was, now]);
    check(`charging off, ${path.replace(id, "…")}: so is the picture`, wasPicture.equals(picture));
    check(`charging off, ${path.replace(id, "…")}: nothing about money`, !now.includes("$7.58") && !now.includes(t("回退不退钱。")) && !now.includes(t("翻译现在不收费。")));
  }
  const old = await go(page, "/settings/balance", OLD), off = await go(page, "/settings/balance", OFF);
  check("charging off: no balance page, where main has one", old.status() === 200 && !(await text(page)).includes("$7.58"), [old.status(), off.status(), (await text(page)).slice(0, 80), await page.title()]);
  await shot(page, "off-balance");
  await ctx.close();
});

for (const [state, says] of [["rich", t("余额 {amount}", { amount: "$7.58" })], ["low", t("余额只剩 {amount}", { amount: "$0.78" })], ["short", t("余额只剩 {amount}", { amount: "$0.05" })]] as const) await part(state, async () => {
  const id = `${state}-${c}`, ctx = await person(id), page = await ctx.newPage(), line = page.locator("p", { hasText: PRICE }).first();
  await go(page, "/home");
  check(`${state}, home: the line`, (await line.innerText()) === `${says} · ${PRICE}`, await line.innerText());
  check(`${state}, home: lines it takes`, true, Math.round((await line.boundingBox())!.height / 20));
  check(`${state}, home: the reason`, (await text(page)).includes(SHORT) === (state === "short"));
  await fits(page, `${state}, home`); await shot(page, `home-${state}`);
  for (const kind of ["slides", "page"] as const) for (const full of [false, true]) {
    await go(page, `/${kind === "page" ? "pages" : "slides"}/${kind}-${full ? "full" : "empty"}-${id}`);
    const unfinished = page.locator("main [role=status]", { hasText: t("上次没有写完") });
    check(`${state}, ${kind}, ${full ? "full" : "empty"}: the reason in the middle, read from the server`, (await unfinished.innerText()).includes(SHORT) === (state === "short"), await unfinished.innerText());
    if (state === "short") await shot(page, `studio-${kind}-${full ? "full" : "empty"}-middle`);
    await tools(page);
    await line.waitFor();
    check(`${state}, ${kind}: the line by the box`, (await line.innerText()) === `${says} · ${PRICE}`);
    await fits(page, `${state}, ${kind}`);
    if (full === (state === "rich")) await shot(page, `studio-${kind}-${state}`);
  }
  await go(page, "/settings/balance");
  const said = await text(page);
  check(`${state}: the balance page`, [PRICE, t("材料越多、写得越长、配图越多就越贵。"), t("回退不退钱。"), t("翻译、读文件、提取产品卡片现在不收费。")].every((s) => said.includes(s)), said.slice(0, 600));
  await fits(page, `${state}, balance page`); await shot(page, `balance-${state}`);
  await ctx.close();
});

await part("too little, then enough", async () => {
  const id = `short-${c}`, ctx = await person(id), page = await ctx.newPage(), before = await count(id), ask = "给德国客户介绍我们的橱柜";
  await go(page, "/home");
  await page.locator('form input[type="file"]').first().setInputFiles({ name: "价格.csv", mimeType: "text/csv", buffer: Buffer.from("型号,单价\nA1,20\n") });
  await page.locator("form textarea").first().fill(ask);
  await page.getByRole("button", { name: t("发送"), exact: true }).click(); await page.waitForTimeout(2000);
  check("refused at home: still there, nothing made, text and file kept, said once", page.url().endsWith("/home") && (await count(id)) === before && (await page.locator("form textarea").first().inputValue()) === ask && (await text(page)).includes("价格.csv") && (await text(page)).split(SHORT).length === 2);
  await shot(page, "home-refused");
  for (const path of ["/settings/balance", "/pages/import"]) {
    const link = page.locator(`form a[href="${path}"][target="_blank"]`).last();
    const [tab] = await Promise.all([ctx.waitForEvent("page"), phone ? link.tap() : link.click()]);
    await tab.waitForLoadState("domcontentloaded");
    check(`the link to ${path} opens beside the page`, new URL(tab.url()).pathname === path && page.url().endsWith("/home")); await tab.close();
  }
  await add(id, 1_000_000);
  await page.getByRole("button", { name: t("发送"), exact: true }).click();
  await page.waitForURL(/\/slides\//, { timeout: 30_000 });
  await tools(page);
  await page.getByText(lang === "zh" ? "本次扣 $0.26" : "This took $0.26").waitFor({ timeout: 40_000 });
  const line = page.locator("p", { hasText: PRICE }).first();
  await page.locator("p", { hasText: PRICE }).filter({ hasText: "$0.79" }).first().waitFor();
  check("money added in another tab was enough; the turn is paid and the line says what is left", (await line.innerText()).startsWith(t("余额只剩 {amount}", { amount: "$0.79" })), await line.innerText());
  check("one project more", (await count(id)) === before + 1);
  await shot(page, "studio-paid");
  await go(page, `/slides/slides-empty-${id}`);
  check("enough again: the reason is gone, the retry is not", !(await text(page)).includes(SHORT) && (await text(page)).includes(t("上次没有写完")));
  await ctx.close();
});

await part("where going back and translating are offered", async () => {
  const id = `rich-${c}`, ctx = await person(id), page = await ctx.newPage();
  const open = async (item: string) => { await page.getByRole("button", { name: t("更多"), exact: true }).click(); await page.getByRole("menuitem", { name: t(item), exact: true }).or(page.getByRole("button", { name: t(item), exact: true })).first().click(); await page.locator("dialog[open]").waitFor(); };
  for (const path of [`slides/slides-full-${id}`, `pages/page-full-${id}`]) {
    await go(page, `/${path}`); await open("版本");
    check(`versions, ${path.split("/")[0]}`, (await page.locator("dialog[open]").innerText()).includes(t("回退不退钱。"))); await shot(page, `versions-${path.split("/")[0]}`);
  }
  await go(page, `/slides/slides-full-${id}`); await open("多语言");
  check("translations", (await page.locator("dialog[open]").innerText()).includes(t("翻译现在不收费。")));
  await page.getByText(t("翻译现在不收费。")).scrollIntoViewIfNeeded(); await shot(page, "translations");
  await go(page, `/slides/slides-full-${id}`); await tools(page);
  const box = page.locator("aside form textarea").first();
  await box.fill("改短一点"); await page.locator("aside form").getByRole("button", { name: t("发送"), exact: true }).click();
  if (phone) { await page.getByText(lang === "zh" ? "本次扣" : "This took").waitFor({ timeout: 40_000 }); await page.getByRole("button", { name: t("关闭"), exact: true }).last().click({ position: { x: 5, y: 300 } }); }
  const note = page.locator("main .note", { hasText: t("回退不退钱。") });
  await note.waitFor({ timeout: 40_000 });
  check("the offer to go back says it", true, await note.innerText()); await shot(page, "offer-to-go-back");
  await ctx.close();
});
await db.end(); await browser.close();
console.log(`${c}: ran ${ran}, passed ${passed}`);
process.exit(ran === passed ? 0 : 1);
