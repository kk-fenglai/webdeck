// Temporary: fix/invites in real browsers, against a production build and a real PostgreSQL. Every browser
// takes every step.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { translate } from "../../apps/web/lib/i18n/core";
import { company, PASSWORD, type Who } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const SITE = process.env.SITE ?? "http://localhost:3000", COOKIE = "authjs.session-token";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const part = `${engine}-${view}-${lang}`, phone = view === "phone";
const viewport = phone ? { width: 390, height: 844 } : { width: 1366, height: 900 };
const t = (zh: string, more?: Record<string, string | number>) => translate(lang, zh, more);

// The words as they were settled, not taken from the site's own list.
const SAYS = {
  zh: {
    other: "这个邀请是发给另一个邮箱的", otherText: (to: string, me: string, org: string) => `邀请发给了 ${to}，你现在登录的是 ${me}。请换成受邀的邮箱登录；没有账号就用它注册。也可以请 ${org} 的管理员按你现在的邮箱重新邀请。`,
    over: "这个邀请已经过期", overText: (org: string) => `请联系 ${org} 的管理员，重新发一次邀请。`,
    none: "这个邀请用不了", noneText: "它可能已经用过，或者已被管理员撤回或重发。请打开最新的一封邀请邮件，或请公司管理员再发一次。",
    member: (org: string) => `你已经是 ${org} 的成员`, enter: "进入", change: "换账号登录", home: "回到首页", company: "创建公司空间",
    only: "只有这个邮箱能用，", earlier: "旧邀请：拿到链接的人都能用，", expired: "已过期（", copy: "复制链接", copied: "已复制", resend: "重发", withdraw: "撤回",
    askResend: (to: string) => `重新发邀请给 ${to}？以前的链接会马上作废。`, askWithdraw: (to: string) => `撤回发给 ${to} 的邀请？链接会马上作废。`, closed: "这个邀请已经被接受或撤回了，刚才的操作没有执行。",
  },
  en: {
    other: "This invitation is for another email address", otherText: (to: string, me: string, org: string) => `It was sent to ${to}, and you are signed in as ${me}. Sign in with the invited address, or register with it if it has no account yet. You can also ask an admin of ${org} to invite the address you use now.`,
    over: "This invitation has expired", overText: (org: string) => `Ask an admin of ${org} to send it again.`,
    none: "This invitation can't be used", noneText: "It may have been used already, or an admin has withdrawn it or sent a new one. Open the latest invitation email, or ask your company's admin to send another.",
    member: (org: string) => `You're already a member of ${org}`, enter: "Open", change: "Sign in with another account", home: "Back to home", company: t("创建公司空间"),
    only: "Only this address can use it. Expires ", earlier: "Earlier invitation: anyone with the link can use it. Expires ", expired: "Expired (", copy: t("复制链接"), copied: t("已复制"), resend: "Resend", withdraw: "Withdraw",
    askResend: (to: string) => `Send ${to} a new invitation? The earlier link stops working at once.`, askWithdraw: (to: string) => `Withdraw the invitation to ${to}? Its link stops working at once.`, closed: "This invitation was already accepted or withdrawn, so nothing was changed.",
  },
}[lang];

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
const shot = async (name: string, w: Window) => {
  const data: Buffer = await w.page.screenshot({ type: "jpeg", quality: 40 });
  appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
};
const mailTo = async (to: string, holds: string) => {
  const found = () => (existsSync(process.env.SENT!) ? readFileSync(process.env.SENT!, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []).findLast((m) => m.to === to && m.text.includes(holds))?.text as string | undefined;
  await until(() => !!found());
  return found() ?? "";
};

const c = await company(part, lang);
const browser = await web("playwright-core")[engine].launch({ executablePath: process.env.BROWSER || undefined });

/** A device: a browser session of its own, with nothing but its language and time zone, or with a cookie from somewhere else. */
async function device(session?: string) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Shanghai", locale: lang === "en" ? "en-GB" : "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.route((u: URL) => u.origin !== SITE, (route: any) => route.abort());
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], ...(session ? [[COOKIE, session]] : [])].map(([name, value]) => ({ name, value, url: SITE })));
  return tab(context);
}
async function tab(context: any) {
  const page = await context.newPage();
  const asked: string[] = [];
  // what a copy button hands to the clipboard, which no browser lets a page of a test read
  await page.addInitScript(`Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.copied = text; } } })`);
  page.setDefaultTimeout(20_000);
  page.on("dialog", (d: any) => { asked.push(d.message()); void d.accept(); });
  page.on("pageerror", (e: Error) => note(`error in the page at ${page.url()}: ${String(e).slice(0, 300)}`));
  page.on("console", (m: any) => { if (m.type() === "error" && !m.text().includes("invite refused")) note(`console at ${page.url()}: ${m.text().slice(0, 300)}`); });
  const settle = () => page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  const go = async (path: string) => { await page.goto(SITE + path, { waitUntil: "load", timeout: 60_000 }); await settle(); };
  const at = () => { const u = new URL(page.url()); return u.pathname + u.search; };
  const arrives = async (path: string | RegExp) => { const ok = await until(() => (typeof path === "string" ? at() === path : path.test(at()))); await settle(); return ok; };
  const text = async () => (await page.locator("body").innerText() as string).replace(/\s+/g, " ");
  const cookie = async () => ((await context.cookies(SITE)) as { name: string; value: string }[]).find((x) => x.name === COOKIE)?.value ?? "";
  return { context, page, asked, go, at, arrives, settle, text, cookie, reload: async () => { await page.reload({ waitUntil: "load" }); await settle(); } };
}
type Window = Awaited<ReturnType<typeof tab>>;

const AT_LOGIN = /^\/login(\?|$)/;
const loginFor = (path: string) => `/login?${new URLSearchParams({ next: path })}`;
/** Fills in the sign-in page the window is on. */
async function fillIn(w: Window, email: string, password: string) {
  await w.page.locator("input[name=email]").fill(email);
  await w.page.locator("input[name=password]").fill(password);
  await w.page.locator("form button[type=submit]").click();
}
async function signedIn(who: Who, to = "/home", password = PASSWORD) {
  const w = await device();
  await w.go("/login");
  await fillIn(w, c.email(who), password);
  if (!await w.arrives(to)) throw new Error(`${who} cannot sign in: ${w.at()} ${await w.text()}`);
  return w;
}
const inviteAt = (token: string) => `/onboarding?invite=${token}`;
/** Nothing sticks out of the window at the side. */
const fits = async (w: Window) => await w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) as boolean;
/** The page of an invitation says this, offers these buttons and nothing about making a company. */
async function says(w: Window, title: string, text: string, buttons: string[]) {
  const heading = (await w.page.locator("h1").innerText()).trim(), all = await w.text();
  const offered = (await w.page.locator("main form button, main .space-y-3 a").allInnerTexts() as string[]).map((b) => b.trim());
  return { ok: heading === title && all.includes(text) && same(offered, buttons) && !all.includes(SAYS.company) && await w.page.locator("input[name=companyName]").count() === 0 && await fits(w), more: [heading, offered, all.slice(0, 700)] };
}
const listed = (w: Window, email: string) => w.page.locator("li", { hasText: email });
const join = async (w: Window) => { await w.page.locator("input[name=myName] >> xpath=ancestor::form").locator("button[type=submit]").click(); return w.arrives("/home"); };
const newcomer = c.email("newcomer"), org = c.org.name;
const admin = await signedIn("ann");
let link = "";

await step("an admin invites", 9, async (check) => {
  await admin.go("/settings");
  await admin.page.locator("input[name=email]").fill(newcomer.toUpperCase());
  await admin.page.locator("form:has(input[name=email]) button[type=submit]").click();
  check("and is back on the settings page, whose address has the invitation's number and not its link", await admin.arrives(/^\/settings\?saved=invite&invite=[0-9a-f-]{36}$/), admin.at());
  const inv = (await c.invitesTo(newcomer))[0];
  link = inviteAt(inv.token);
  check("the invitation is for the address in small letters, for seven days, for nobody else", inv.anyEmail === null && Math.abs(inv.expiresAt!.getTime() - Date.now() - 7 * 86_400_000) < 120_000, inv);
  check("the page shows the link to pass on", (await admin.page.locator("p.note code").innerText()) === SITE + link);
  const row = listed(admin, newcomer);
  check("the list says that only this address can use it, and until when", (await row.innerText()).includes(SAYS.only), await row.innerText());
  await row.getByRole("button", { name: SAYS.copy, exact: true }).click();
  await row.getByRole("button", { name: SAYS.copied, exact: true }).waitFor();
  const copied = await admin.page.evaluate("window.copied");
  check("copying the link in the list copies that link", copied === SITE + link, copied);
  check("an earlier one says that anyone with the link can use it, and until when", (await listed(admin, c.email("earlier")).innerText()).includes(SAYS.earlier), await listed(admin, c.email("earlier")).innerText());
  const over = listed(admin, c.email("late"));
  check("one that has ended says so and offers no link", (await over.innerText()).includes(SAYS.expired) && await over.getByRole("button", { name: SAYS.copy, exact: true }).count() === 0, await over.innerText());
  const sides = await admin.page.locator("section:has(input[name=inviteId])").evaluate((e: HTMLElement) => {
    const list = e.querySelector("li:has(input[name=inviteId])")!.closest("ul")!, withIt = e.getBoundingClientRect().right;
    list.style.display = "none";
    const without = e.getBoundingClientRect().right;
    list.style.display = "";
    return [withIt, without];
  }) as number[];
  check("the page fits the window, and the list makes nothing wider", await fits(admin) && sides[0] === sides[1], sides);
  await listed(admin, newcomer).scrollIntoViewIfNeeded();
  await shot("settings", admin);
  const mail = await mailTo(newcomer, link);
  check("the mail has the link, says that the address counts, and for how long", mail.includes("要用收到这封邮件的邮箱登录或注册，才能加入。链接 7 天内有效。"), mail);
});

await step("opened with another account", 6, async (check) => {
  const w = await signedIn("cai", "/onboarding");
  await w.go(link);
  const said = await says(w, SAYS.other, SAYS.otherText(`${newcomer[0]}***@example.com`, c.email("cai"), org), [SAYS.change]);
  await shot("other-address", w);
  check("the page says whose it is, half covered, who is signed in, and what to do", said.ok, said.more);
  check("the whole invited address is nowhere in it", !(await w.page.content()).includes(newcomer));
  await w.page.getByRole("button", { name: SAYS.change, exact: true }).click();
  check("changing the account leads to the sign-in page, which leads back", await w.arrives(loginFor(link)), w.at());
  await w.page.locator(`a[href*="mode=register"]`).click();
  await w.page.locator("input[name=confirm]").waitFor();
  for (const [name, value] of [["email", newcomer], ["name", "Newcomer Li"], ["password", PASSWORD], ["confirm", PASSWORD]]) await w.page.locator(`input[name=${name}]`).fill(value);
  await w.page.locator("form button[type=submit]").click();
  check("registering with the invited address leads back to the invitation", await w.arrives(link), w.at());
  check("which now lets them in", (await w.text()).includes(newcomer) && await fits(w) && await join(w), [w.at(), await w.text()]);
  check("as a member, once, and the invitation is used", await c.isIn(newcomer) === 1 && !!(await c.invitesTo(newcomer))[0].acceptedAt);
  await w.context.close();
});

await step("opened without being signed in", 3, async (check) => {
  const w = await device(), to = inviteAt(c.tokens.ivy);
  await w.go(to);
  check("the sign-in page comes first", w.at() === loginFor(to), w.at());
  await fillIn(w, c.email("ivy"), PASSWORD);
  check("then the invitation", await w.arrives(to), w.at());
  check("which lets them in", await join(w) && await c.isIn(c.email("ivy")) === 1, w.at());
  await w.context.close();
});

await step("cannot be used", 6, async (check) => {
  const w = await signedIn("cai", "/onboarding"), member = await signedIn("max");
  await w.go(inviteAt(c.tokens.late));
  const over = await says(w, SAYS.over, SAYS.overText(org), [SAYS.change]);
  await shot("expired", w);
  check("one that has ended says so and whom to ask", over.ok, over.more);
  await w.go(link);
  const used = await says(w, SAYS.none, SAYS.noneText, [SAYS.change]);
  await shot("unknown", w);
  check("one that is used says what may have happened", used.ok, used.more);
  await w.go(inviteAt("no-such-invitation"));
  const none = await says(w, SAYS.none, SAYS.noneText, [SAYS.change]);
  check("one that does not exist says the same", none.ok, none.more);
  await member.go(inviteAt("no-such-invitation"));
  const home = await says(member, SAYS.none, SAYS.noneText, [SAYS.home, SAYS.change]);
  check("someone with a company can also go back to it", home.ok, home.more);
  await member.go(inviteAt(c.tokens.ivy));
  const already = await says(member, SAYS.member(org), "", [SAYS.enter]);
  await shot("member", member);
  check("a member is told so", already.ok, already.more);
  await member.page.getByRole("button", { name: SAYS.enter, exact: true }).click();
  check("and goes in", await member.arrives("/home"), member.at());
  for (const x of [w, member]) await x.context.close();
});

await step("sent again and withdrawn", 9, async (check) => {
  const email = c.email("earlier"), before = c.tokens.earlier;
  await admin.go("/settings");
  await listed(admin, email).getByRole("button", { name: SAYS.resend, exact: true }).click();
  check("sending an earlier one again asks first, and is done", await admin.arrives(/^\/settings\?saved=invite&invite=/) && admin.asked.at(-1) === SAYS.askResend(email), [admin.at(), admin.asked]);
  check("it is then for its address only", (await listed(admin, email).innerText()).includes(SAYS.only), await listed(admin, email).innerText());
  const now = (await c.invitesTo(email))[0];
  const w = await signedIn("cai", "/onboarding");
  await w.go(inviteAt(before));
  check("the earlier link has stopped", now.token !== before && (await says(w, SAYS.none, SAYS.noneText, [SAYS.change])).ok, await w.text());
  await w.go(inviteAt(now.token));
  check("the new one is not for another account", (await w.page.locator("h1").innerText()) === SAYS.other, await w.text());
  await admin.go("/settings");
  const stale = await tab(admin.context);
  await stale.go("/settings");
  await listed(admin, email).getByRole("button", { name: SAYS.withdraw, exact: true }).click();
  check("withdrawing asks first, and takes it off the list", await until(async () => await listed(admin, email).count() === 0) && admin.asked.at(-1) === SAYS.askWithdraw(email) && (await c.invitesTo(email)).length === 0, [admin.at(), admin.asked]);
  await w.go(inviteAt(now.token));
  check("its link has stopped", (await says(w, SAYS.none, SAYS.noneText, [SAYS.change])).ok, await w.text());
  await listed(stale, email).getByRole("button", { name: SAYS.withdraw, exact: true }).click();
  check("a second window that still lists it is told that nothing was done", await until(async () => (await stale.text()).includes(SAYS.closed)), await stale.text());
  await w.go(inviteAt(c.tokens.anyone));
  check("another earlier one lets in whoever has the link", await join(w) && await c.isIn(c.email("cai")) === 1, [w.at(), await w.text()]);
  await w.go("/settings");
  check("someone who is not an admin sees no invitations", await w.page.locator("input[name=inviteId]").count() === 0 && !(await w.text()).includes(c.email("late")));
  await stale.page.close();
  await w.context.close();
});

await step("the mail is not taken", 3, async (check) => {
  const email = c.email("refused");
  await admin.go("/settings");
  await admin.page.locator("input[name=email]").fill(email);
  await admin.page.locator("form:has(input[name=email]) button[type=submit]").click();
  check("the page says so", await admin.arrives(/^\/settings\?saved=invite-not-sent&invite=/) && await admin.page.locator("p.note [role=alert]").count() === 1, admin.at());
  const [inv] = await c.invitesTo(email);
  check("and still has the link to pass on", (await admin.page.locator("p.note code").innerText()) === SITE + inviteAt(inv.token));
  await admin.go(`/settings?saved=invite&link=${encodeURIComponent("https://elsewhere.example/x")}`);
  check("a link written into the address is not shown", !(await admin.page.content()).includes("elsewhere.example/x\"") && !(await admin.text()).includes("elsewhere.example"), await admin.text());
});

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
