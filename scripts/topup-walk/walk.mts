// Temporary: walk.mts <zh|en>-<desktop|phone>. Top-ups and charging on (:3000), both off (:3001), on one database.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt"), { Client } = web("pg"), { chromium } = web("playwright-core"), Stripe = web("stripe");
const { translate } = web("./lib/i18n/core.ts");
const [lang, view] = process.argv[2].split("-") as ["zh" | "en", string], c = `${lang}-${view}`, phone = view === "phone", me = `me-${c}`;
const t = (s: string, v?: object) => translate(lang, s, v) as string, COOKIE = "authjs.session-token", SITE = "http://localhost:3000";
const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
let ran = 0, passed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${c}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
const browser = await chromium.launch(), problems: string[] = [];
async function person(id: string) {
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, hasTouch: phone, isMobile: phone, locale: lang === "zh" ? "zh-CN" : "en-US" });
  const token = await encode({ token: { sub: id, sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  await ctx.addCookies([[COOKIE, token], ["lang", lang], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
  ctx.setDefaultTimeout(15_000);
  await ctx.route("https://checkout.stripe.com/**", (r: any) => r.fulfill({ contentType: "text/html", body: "<h1>Stripe</h1>" }));
  const page = await ctx.newPage();
  page.on("pageerror", (e: Error) => problems.push(String(e))); page.on("console", (m: any) => { if (m.type() === "error") problems.push(m.text()); });
  return page;
}
const text = (page: any) => page.evaluate(() => document.body.innerText) as Promise<string>;
const shot = async (page: any, name: string) => {
  check(`${name}: nothing runs off the side`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.waitForTimeout(300); const d: Buffer = await page.screenshot({ type: "jpeg", quality: 60, fullPage: true });
  d.toString("base64").match(/.{1,4000}/g)!.forEach((x, i) => console.log(`SHOT ${name}-${c} ${i} ${x}`));
};
const says = async (page: any, what: string, words: string) => { const ok = await page.getByText(words, { exact: false }).first().waitFor().then(() => true, () => false); check(what, ok, ok ? "" : (await text(page)).slice(0, 600)); };
const stripe = async (path: string) => (await fetch(`http://127.0.0.1:3492/_/${path}`)).json();
let n = 0;
const tell = async (type: string, object: object, secret = process.env.STRIPE_WEBHOOK_SECRET!) => {
  const payload = JSON.stringify({ id: `evt_${c}_${++n}`, object: "event", type, data: { object } });
  return (await fetch(`${SITE}/api/stripe/webhook`, { method: "POST", body: payload, headers: { "stripe-signature": Stripe.webhooks.generateTestHeaderString({ payload, secret }) }, redirect: "manual" })).status;
};
const go = (page: any, path: string, site = SITE) => page.goto(site + path, { waitUntil: "networkidle" });
const ADD = t("充值"), CONTACT = t("要充值，请写信到 {contact}。").split("{")[0], CHECKING = t("正在确认付款，页面会自动更新。"), OWED = t("有一笔充值已退款或被银行收回，余额不够减。再充值会先补上这部分。");
try {
  const page = await person(me);
  await go(page, "/settings/balance", "http://localhost:3001");
  check("switched off: no way to add money, an address instead", !(await text(page)).includes("$20") && (await text(page)).includes(CONTACT)); await shot(page, "off");
  await go(page, "/settings"); await page.locator('a[href="/settings/balance"]').first().click(); await page.waitForURL("**/settings/balance");
  await says(page, "the page says how", t("充多少到账多少。在 Stripe 的页面付款，Allpage 看不到你的卡号。"));
  check("the address to write to for money is gone", !(await text(page)).includes(CONTACT));
  check("three amounts", (await page.locator('button[name="dollars"]').allInnerTexts()).join() === "$10,$20,$50"); await shot(page, "start");

  await page.getByRole("button", { name: "$50", exact: true }).click();
  await says(page, "a page that cannot be opened: nothing was charged", t("现在打不开付款页，没有扣钱。请过一会儿再试。")); await shot(page, "closed");

  await page.getByRole("button", { name: "$20", exact: true }).click(); await page.waitForURL("https://checkout.stripe.com/**");
  const id = page.url().split("/").at(-1)!, s = await stripe(`session?id=${id}`);
  check("the order is for this person, $20, by card, in their language", s.asked["payment_intent_data[metadata][allpage_user]"] === me && s.asked["line_items[0][price_data][unit_amount]"] === "2000" && s.asked["allowed_payment_method_types[0]"] === "card" && s.asked.locale === lang, s);
  check("it comes back to this site", s.success_url === `${SITE}/settings/balance?paid={CHECKOUT_SESSION_ID}` && s.cancel_url === `${SITE}/settings/balance`, s);
  await go(page, new URL(s.cancel_url).pathname);
  check("called off: nothing is said and nothing added", !(await text(page)).includes(CHECKING) && (await text(page)).includes("$0.00"));

  await stripe(`pay?id=${id}`);
  const back = s.success_url.replace("{CHECKOUT_SESSION_ID}", id).replace(SITE, "");
  await go(page, back); await says(page, "paid, before the notice: it waits", CHECKING); await shot(page, "waiting");
  check("a notice with another signature is refused", await tell("checkout.session.completed", { payment_intent: s.payment_intent }, "whsec_other") === 400);
  check("the notice needs no sign-in and is not sent elsewhere", await tell("checkout.session.completed", { payment_intent: s.payment_intent }) === 200);
  await says(page, "the page follows by itself", t("已到账 {amount}。", { amount: "$20.00" }));
  check("the entry has its name", (await page.locator("tbody tr").first().innerText()).includes(t("充值@entry"))); await shot(page, "added");
  check("the same again adds nothing", await tell("checkout.session.completed", { payment_intent: s.payment_intent }) === 200);
  await page.reload({ waitUntil: "networkidle" }); check("still $20.00 and one entry", await page.locator("tbody tr").count() === 1);
  await page.waitForTimeout(500);
  const subject = lang === "zh" ? "已到账 $20.00" : "$20.00 added to your Allpage balance", log = readFileSync(process.env.SITE_LOG!, "utf8");
  check("one mail", log.split(`[webdeck mail → ${me}@example.com] ${subject}`).length === 2);

  const other = await person(`other-${c}`);
  await go(other, back); check("someone else sees nothing of it", !(await text(other)).includes(t("已到账 {amount}。", { amount: "$20.00" })) && !(await text(other)).includes(CHECKING));

  await db.query("select post_to_ledger($1, 'charge', -3000000, $2, 'page', $3)", [me, `charge:walk-${c}`, `walk-${c}`]);
  const r = await stripe(`refund?payment=${s.payment_intent}&cents=2000`);
  check("a refund is taken", await tell("refund.created", r) === 200);
  await go(page, "/settings/balance"); await says(page, "below zero: the page says why", OWED);
  check("−$3.00", (await text(page)).includes("−$3.00")); check("the refund has its name", (await page.locator("tbody tr").first().innerText()).includes(t("充值退款"))); await shot(page, "below");
  await go(page, "/settings"); await says(page, "below zero: the settings", t("余额是 {amount}。看每一笔花费和充值。", { amount: "−$3.00" })); await shot(page, "below-settings");
  check("the browser had nothing to complain about", problems.length === 0, problems);
} catch (e) { check("the walk broke off", false, String(e)); }
console.log(`${c}: ${passed} of ${ran}`); await browser.close(); await db.end(); process.exit(passed === ran && ran > 25 ? 0 : 1);
