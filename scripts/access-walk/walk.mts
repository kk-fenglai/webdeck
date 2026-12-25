// Temporary: fix/small-access in real browsers, against a production build and a real PostgreSQL.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { users } from "../../apps/web/lib/db/schema";
import { translate } from "../../apps/web/lib/i18n/core";
import { account, asking, companies, NAMES, PASSWORD, pendingOf } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = process.env.SITE ?? "http://localhost:3000", OTHER = process.env.OTHER ?? "http://127.0.0.1:3003", CONFIRM = "/api/account/confirm-email";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const part = `${engine}-${view}-${lang}`, phone = view === "phone";
const viewport = phone ? { width: 390, height: 844 } : { width: 1366, height: 900 };
const t = (zh: string, more?: Record<string, string | number>) => translate(lang, zh, more);

// The words as they were settled, not taken from the site's own list.
const SAYS = {
  zh: {
    tab: "确认新的登录邮箱 · Allpage", ask: (email: string) => `把登录邮箱改成 ${email}`, button: "确认修改",
    lead: "点「确认修改」后才会生效，以后就用这个邮箱登录 Allpage。如果不是你本人操作，关掉这个页面即可，什么都不会改变。",
    changed: ["登录邮箱已修改", "以后请用新邮箱登录 Allpage。"], expired: ["确认链接已过期", "登录邮箱没有改变。要继续修改，请登录后到「个人账号」重新发起。"],
    taken: ["这个邮箱已经被另一个账号使用", "登录邮箱没有改变。可以登录后到「个人账号」取消这次修改，再换一个邮箱。"],
    invalid: ["这个确认链接已经失效", "这次修改可能已经取消，或者你后来又申请了一次。请登录后到「个人账号」查看现在的登录邮箱。"],
    sent: "确认邮件已发出。打开新邮箱里的链接并点「确认修改」后，登录邮箱才会修改。", mine: "只统计你能打开的内容。",
  },
  en: {
    tab: "Confirm your new sign-in email · Allpage", ask: (email: string) => `Change the sign-in email to ${email}`, button: "Confirm change",
    lead: "Nothing changes until you press Confirm change. After that, this is the email you sign in to Allpage with. If you did not ask for this, close this page and nothing will change.",
    changed: ["Sign-in email changed", "Sign in to Allpage with the new address from now on."], expired: ["This confirmation link has expired", "Your sign-in email has not changed. To change it, sign in and start again under My account."],
    taken: ["Another account already uses this email", "Your sign-in email has not changed. Sign in, cancel this change under My account, and choose another address."],
    invalid: ["This confirmation link no longer works", "The change may have been cancelled, or you may have asked for another one since. Sign in to see your current sign-in email under My account."],
    sent: "Confirmation email sent. Your sign-in email changes once you open the link in the new inbox and press Confirm change.", mine: "Counts only what you can open.",
  },
}[lang];
const GATE = { slides: ["受密码保护的幻灯片", "Password-protected deck"], page: ["受密码保护的页面", "Password-protected page"] };

let expected = 0, ran = 0, passed = 0;
type Check = (what: string, ok: boolean, more?: unknown) => void;
const until = async (ok: () => Promise<boolean> | boolean, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const note = (what: string) => console.log(`note ${part}: ${what}`);
/** `checks` parts of the walk; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = async (name: string, checks: number, run: (check: Check) => Promise<void>) => {
  expected += checks;
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
  try { await run(check); } catch (e) { console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900)); }
  if (mine !== checks) console.log(`FAIL ${part}: ${name}: ${checks} checks expected, ${mine} ran`);
};
const shot = async (name: string, page: any) => {
  const data: Buffer = await page.screenshot({ type: "jpeg", quality: 40 });
  appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
};
const mailsTo = (to: string) => (existsSync(process.env.SENT!) ? readFileSync(process.env.SENT!, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []).filter((m) => m.to === to) as { subject: string; text: string }[];

const browser = await web("playwright-core")[engine].launch({ executablePath: process.env.BROWSER || undefined });
const c = await companies(part, lang);

/** A window: with `who` that person's, signed in; otherwise nobody's, which has nothing but its own language to go by. */
async function open(who?: keyof typeof NAMES) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Shanghai", locale: lang === "en" ? "en-GB" : "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.route((u: URL) => u.origin !== SITE && u.origin !== OTHER, (route: any) => route.abort());
  if (who) {
    const cookies = [["lang", lang], ["tz", "Asia/Shanghai"], ["authjs.session-token", await encode({ token: { sub: c.id(who) }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })]];
    await context.addCookies(cookies.map(([name, value]) => ({ name, value, url: SITE })));
  }
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  /** Loads an address of the site, waits until it answers to clicks, and gives its status. */
  const go = async (path: string) => { const res = await page.goto(SITE + path, { waitUntil: "load", timeout: 60_000 }); if (who) await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {}); return res?.status() as number; };
  /** Presses a button that leads to another page, and gives that page's status and the request. */
  const press = async (button: any) => { const [res] = await Promise.all([page.waitForNavigation({ waitUntil: "load" }), button.click()]); return { status: res?.status() as number, request: res?.request() }; };
  const text = async () => (await page.locator("body").innerText() as string).replace(/\s+/g, " ");
  return { context, page, go, press, text };
}
type Window = Awaited<ReturnType<typeof open>>;
const fits = (w: Window) => w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) as Promise<boolean>;
const confirmButton = (w: Window) => w.page.locator("form button");
/** What the confirmation page says once it asks nothing any more. */
const answers = async (w: Window, words: string[]) => same([await w.page.locator("h1").innerText(), await w.page.locator(".lead").innerText()], words) && await confirmButton(w).count() === 0;
const asks = async (w: Window, email: string) => await w.page.title() === SAYS.tab && await w.page.locator("h1").innerText() === SAYS.ask(email) && await w.page.locator(".lead").innerText() === SAYS.lead && await confirmButton(w).innerText() === SAYS.button;
/** A form on another site's page that leads here, pressed; `token` undefined leaves it out. */
async function fromElsewhere(w: Window, token?: string) {
  await w.page.goto(`${OTHER}/elsewhere?${new URLSearchParams({ to: SITE + CONFIRM, ...(token === undefined ? {} : { token }) })}`);
  return w.press(w.page.getByRole("button", { name: "Go" }));
}

const visitor = await open(), mover = await open("mover"), OLD = `${c.id("mover")}@example.com`;
/** Asks for another address on the account page, and gives the token of the mail that came. */
async function ask(email: string, check?: Check) {
  await mover.go("/settings/account");
  await mover.page.getByRole("button", { name: t("修改"), exact: true }).click();
  const dialog = mover.page.locator("dialog[open]");
  await dialog.locator("input[name=email]").fill(email);
  await dialog.getByRole("button", { name: t("发送确认邮件"), exact: true }).click();
  await mover.page.waitForURL(/em=sent/);
  await until(() => mailsTo(email).length > 0);
  const [mail, ...more] = mailsTo(email), token = mail?.text.match(/confirm-email\?token=([\w-]+)/)?.[1] ?? "";
  check?.("the page says that nothing changes before the button is pressed", (await mover.text()).includes(SAYS.sent), await mover.text());
  check?.("one mail with the link goes to the new address", token.length > 40 && !more.length, [mail, more.length]);
  return token;
}
const first = `${c.id("mover")}-first@example.com`;
let token = "";

await step("asking for another address", 2, async (check) => { token = await ask(first, check); await shot("asked", mover.page); });

await step("the link is only opened", 4, async (check) => {
  const before = await account(c.id("mover")), loaded: string[] = [];
  visitor.page.on("request", (r: any) => loaded.push(r.url()));
  const status = await visitor.go(`${CONFIRM}?token=${token}`);
  check("signed out, it names the new address and has the button", status === 200 && await asks(visitor, first), [status, await visitor.page.title(), await visitor.text()]);
  check("it loads nothing but itself", loaded.filter((u) => !u.endsWith("/favicon.ico")).length === 1, loaded);
  check("it fits the window", await fits(visitor));
  await shot("confirm", visitor.page);
  await visitor.go(`${CONFIRM}?token=${token}`);
  await mover.go(`${CONFIRM}?token=${token}`);
  check("opened three times, also by the person signed in: nothing changed, and the old address got no mail", same(await account(c.id("mover")), before) && !mailsTo(OLD).length, [before, await account(c.id("mover")), mailsTo(OLD)]);
});

await step("a form on another site, without the right token", 5, async (check) => {
  const before = await account(c.id("mover"));
  for (const [who, w] of [["signed out", visitor], ["signed in", mover]] as const) for (const [what, wrong] of [["no token", undefined], ["a wrong token", `${token.slice(0, -4)}AAAA`]] as const) {
    const { status } = await fromElsewhere(w, wrong);
    check(`${who}, ${what}: it does not work, and nothing changed`, status === 404 && await answers(w, SAYS.invalid) && same(await account(c.id("mover")), before), [status, await w.text(), await account(c.id("mover"))]);
  }
  await mover.go("/settings/account");
  const text = await mover.text();
  check("they are still signed in, with their address and the change that waits", text.includes(OLD) && text.includes(first) && await mover.page.getByRole("button", { name: t("取消修改"), exact: true }).count() === 1, text);
});

await step("the button is pressed", 6, async (check) => {
  await visitor.go(`${CONFIRM}?token=${token}`);
  const { status, request } = await visitor.press(confirmButton(visitor));
  check("signed out, it says that the address is changed", status === 200 && request.method() === "POST" && await answers(visitor, SAYS.changed), [status, await visitor.text()]);
  await shot("changed", visitor.page);
  const sent = await request.allHeaders();
  note(`the browser says it sent origin ${JSON.stringify(sent.origin)} and referer ${JSON.stringify(sent.referer)}`);
  const now = await account(c.id("mover"));
  check("it is", now.email === first && now.pendingEmail === null && now.emailVerified !== null, now);
  check("opened again, the link says so too", await visitor.go(`${CONFIRM}?token=${token}`) === 200 && await answers(visitor, SAYS.changed), await visitor.text());
  await fromElsewhere(visitor, token);
  check("the used token in a form on another site changes nothing", await answers(visitor, SAYS.changed) && same(await account(c.id("mover")), now), [await visitor.text(), await account(c.id("mover"))]);
  check("the old address is told once", mailsTo(OLD).length === 1 && mailsTo(OLD)[0].text.includes(first), mailsTo(OLD));
  await mover.go("/settings/account");
  check("the window signed in before is still signed in, and shows the new address", new URL(mover.page.url()).pathname === "/settings/account" && (await mover.text()).includes(first), [mover.page.url(), await mover.text()]);
});

await step("what the browser may say about where it comes from", 1, async (check) => {
  const own = await asking(part, "null");
  const res = await fetch(SITE + CONFIRM, { method: "POST", headers: { origin: "null" }, body: new URLSearchParams({ token: own.token }) });
  check("Origin: null with the right token changes the address", res.status === 200 && (await account(own.id)).email === own.to, [res.status, await account(own.id)]);
  const elsewhere = await asking(part, "elsewhere"), { status } = await fromElsewhere(visitor, elsewhere.token);
  note(`not a check: the right token in a form on another site answers ${status}, and the address is ${(await account(elsewhere.id)).email === elsewhere.to ? "changed" : "not changed"}; the token is what counts, not where it is sent from`);
});

await step("called off, and asked for again", 6, async (check) => {
  const second = `${c.id("mover")}-second@example.com`, third = `${c.id("mover")}-third@example.com`;
  const old = await ask(second);
  await visitor.go(`${CONFIRM}?token=${old}`);
  const asked = await asks(visitor, second);
  await mover.go("/settings/account");
  await mover.page.getByRole("button", { name: t("取消修改"), exact: true }).click();
  await until(async () => (await account(c.id("mover"))).pendingEmail === null);
  const off = await account(c.id("mover"));
  const { status } = await visitor.press(confirmButton(visitor));
  check("called off while the page was open: the button says that the link no longer works", asked && status === 404 && await answers(visitor, SAYS.invalid), [asked, status, await visitor.text()]);
  await shot("no-longer-works", visitor.page);
  check("so does the link", await visitor.go(`${CONFIRM}?token=${old}`) === 404 && await answers(visitor, SAYS.invalid), await visitor.text());
  const elsewhere = await fromElsewhere(visitor, old);
  check("and its token in a form on another site; the address is as it was", elsewhere.status === 404 && same(await account(c.id("mover")), off) && off.email === first, [elsewhere.status, off, await account(c.id("mover"))]);
  const fresh = await ask(third);
  check("asked for again, the old link still does not work", await visitor.go(`${CONFIRM}?token=${old}`) === 404 && await answers(visitor, SAYS.invalid), await visitor.text());
  check("the new one asks", await visitor.go(`${CONFIRM}?token=${fresh}`) === 200 && await asks(visitor, third), await visitor.text());
  check("and nothing changed yet", (await account(c.id("mover"))).email === first && await pendingOf(c.id("mover"), fresh), await account(c.id("mover")));
});

await step("too late, or taken", 2, async (check) => {
  const late = await asking(part, "late", { late: true });
  const lateStatus = await visitor.go(`${CONFIRM}?token=${late.token}`);
  check("after 24 hours the link says that it has expired", lateStatus === 410 && await answers(visitor, SAYS.expired), [lateStatus, await visitor.text()]);
  const beaten = await asking(part, "beaten");
  await visitor.go(`${CONFIRM}?token=${beaten.token}`);
  await db.insert(users).values({ id: `${part}-faster`, email: beaten.to });
  const { status } = await visitor.press(confirmButton(visitor));
  check("taken by another account while the page was open, it says so and changes nothing", status === 409 && await answers(visitor, SAYS.taken) && (await account(beaten.id)).email === `${beaten.id}@example.com`, [status, await visitor.text()]);
});

const LABELS = ["本周发出的幻灯片", "已被打开", "石沉大海", "累计已发布"];
for (const [who, numbers, total, reps, feed, hidden] of [
  ["boss", [5, 4, 1, 5], 7, [["ann", 1, 1, 0], ["ben", 3, 2, 1], ["boss", 1, 1, 0]], Array(20).fill("ben-private"), []],
  ["ann", [3, 2, 1, 3], 4, [["ann", 1, 1, 0], ["ben", 1, 0, 1], ["boss", 1, 1, 0]], ["ann-private", "boss-org", "boss-org"], ["ben-private", "ben-export", "boss-draft"]],
  ["newcomer", [0, 0, 0, 0], 0, [], [], ["owner-private"]],
] as [keyof typeof NAMES, number[], number, [keyof typeof NAMES, number, number, number][], string[], string[]][]) await step(`the dashboard of ${who}`, 4, async (check) => {
  const w = await open(who), status = await w.go("/dashboard"), text = await w.text();
  const near = (label: string, where: string) => w.page.locator(`xpath=//div[normalize-space(text())="${t(label)}"]/${where}-sibling::div[1]`).innerText() as Promise<string>;
  const seen = await Promise.all(LABELS.map((l) => near(l, "preceding"))), sum = await near(LABELS[3], "following");
  check("its numbers", status === 200 && new URL(w.page.url()).pathname === "/dashboard" && same(seen.map(Number), numbers) && sum === t("共 {n} 份幻灯片", { n: total }), [status, w.page.url(), seen, sum]);
  const rows = (await w.page.locator("table tbody tr").evaluateAll((trs: HTMLTableRowElement[]) => trs.map((tr) => [...tr.cells].map((td) => td.innerText.trim())))) as string[][];
  const titles = await w.page.locator('li a[href*="?tab=analytics"]').allInnerTexts() as string[];
  check("its rows by rep and its openings", same(rows.sort((a, b) => a[0].localeCompare(b[0])), reps.map(([name, ...n]) => [NAMES[name], ...n.map(String)])) && same(titles, feed.map(c.title)), [rows, titles]);
  const source = await (await w.context.request.get(`${SITE}/dashboard`)).text() as string;
  const leaked = hidden.filter((d) => source.includes(c.id(d)));
  check(hidden.length ? "nothing of what they cannot open is in the page's source" : "a colleague's private one is in the page's source", hidden.length ? !leaked.length : source.includes(c.title("ben-private")), leaked);
  check("the line that it counts only what they can open", text.includes(SAYS.mine) === (who !== "boss"), text);
  if (!await fits(w)) note(`the dashboard of ${who} is wider than the window`);
  await shot(`dashboard-${who}`, w.page);
  await w.context.close();
});

for (const kind of ["slides", "page"] as const) await step(`the password page of a ${kind} link`, 4, async (check) => {
  const { path, secret, company } = await c.link(kind, { password: PASSWORD }), w = await open(), [zh, en] = GATE[kind];
  const told = /SECRET|Mueller/, raw = await fetch(SITE + path, { headers: { "accept-language": lang } }), source = await raw.text();
  check("neither the title nor the customer is in its source or its headers", raw.status === 401 && !told.test(source + JSON.stringify([...raw.headers])) && source.includes(company), [raw.status, source.match(told), [...raw.headers]]);
  const heading = async () => await w.page.title() === zh && await w.page.locator("h1").evaluate((h: HTMLElement) => h.textContent) === zh + en && !told.test(await w.page.content());
  const status = await w.go(path);
  check("in the browser it says what it is, in both languages, and fits the window", status === 401 && await heading() && (await w.text()).includes("Enter the password the sender gave you.") && await fits(w), [status, await w.page.title(), await w.text()]);
  await shot(`password-${kind}`, w.page);
  const give = async (password: string) => { await w.page.locator("input[name=password]").fill(password); await w.press(w.page.locator("button[type=submit]")); };
  await give("wrong");
  check("a wrong password: said to be wrong, still no title", await w.page.locator("[role=alert]").count() === 1 && await heading(), [w.page.url(), await w.text()]);
  await give(PASSWORD);
  check("the right one: the title", (await w.page.title()).includes(secret), [w.page.url(), await w.page.title()]);
  await w.context.close();
});
await step("a link that asks for an email", 1, async (check) => {
  const { path, secret } = await c.link("page", { requireEmail: true }), status = await visitor.go(path);
  check("still shows its title", status === 401 && await visitor.page.title() === secret && await visitor.page.locator("h1").innerText() === secret, [status, await visitor.page.title()]);
});

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
