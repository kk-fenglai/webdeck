// Temporary: fix/password-tries in real browsers, against a production build and a real PostgreSQL. Every browser
// takes every step.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { translate } from "../../apps/web/lib/i18n/core";
import { company, PASSWORD, type Who } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const SITE = "http://localhost:3000", NO_MAIL = "http://localhost:3001", COOKIE = "authjs.session-token", ACCOUNT = "/settings/account";
/** Two networks, as the host in front of the site names them. */
const OFFICE = "203.0.113.7", HOME = "198.51.100.4";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const part = `${engine}-${view}-${lang}`, phone = view === "phone";
const viewport = phone ? { width: 390, height: 844 } : { width: 1366, height: 900 };
const t = (zh: string, more?: Record<string, string | number>) => translate(lang, zh, more);

// The words as they were settled, not taken from the site's own list. The window may be 14 minutes from its end by the time they are read.
const SAYS = {
  zh: {
    mail: /^密码输错次数太多。请等 1[45] 分钟再试，也可以改用邮件链接登录。$/, wait: /^密码输错次数太多。请等 1[45] 分钟再试。$/,
    link: /密码输错次数太多。请等 1[45] 分钟再试，或向发给你链接的人确认密码。/, wrong: "邮箱或密码不正确。", current: "当前密码不正确。",
  },
  en: {
    mail: /^Too many wrong passwords\. Wait 1[45] minutes and try again, or sign in with an email link\.$/, wait: /^Too many wrong passwords\. Wait 1[45] minutes and try again\.$/,
    link: /Too many wrong passwords\. Wait 1[45] minutes and try again, or ask the person who sent you the link for the password\./, wrong: t("邮箱或密码不正确。"), current: t("当前密码不正确。"),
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
const c = await company(part, lang);
const browser = await web("playwright-core")[engine].launch({ executablePath: process.env.BROWSER || undefined });

/** A device in a network: a browser session of its own, with nothing but its language and time zone. */
async function device(from = OFFICE, site = SITE) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Shanghai", extraHTTPHeaders: { "x-forwarded-for": from }, locale: lang === "en" ? "en-GB" : "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.route((u: URL) => u.origin !== site, (route: any) => route.abort());
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"]].map(([name, value]) => ({ name, value, url: site })));
  return tab(context, site);
}
async function tab(context: any, site: string) {
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (e: Error) => note(`error in the page at ${page.url()}: ${String(e).slice(0, 300)}`));
  page.on("console", (m: any) => { if (m.type() === "error" && !/\b(401|429)\b/.test(m.text())) note(`console at ${page.url()}: ${m.text().slice(0, 300)}`); });
  const settle = () => page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  const go = async (path: string) => { await page.goto(site + path, { waitUntil: "load", timeout: 60_000 }); await settle(); };
  const at = () => { const u = new URL(page.url()); return u.pathname + u.search; };
  const arrives = async (path: string | RegExp) => { const ok = await until(() => (typeof path === "string" ? at() === path : path.test(at()))); await settle(); return ok; };
  const text = async () => (await page.locator("body").innerText() as string).replace(/\s+/g, " ");
  const cookie = async () => ((await context.cookies(site)) as { name: string; value: string }[]).find((x) => x.name === COOKIE)?.value ?? "";
  return { context, page, site, go, at, arrives, settle, text, cookie, reload: async () => { await page.reload({ waitUntil: "load" }); await settle(); } };
}
type Window = Awaited<ReturnType<typeof tab>>;

/** Uses the sign-in form of the page the window is on. Null once it led away, else what the form says. */
async function tries(w: Window, email: string, password: string): Promise<string | null> {
  await w.page.locator("input[name=email]").fill(email);
  await w.page.locator("input[name=password]").fill(password);
  const answered = w.page.waitForResponse((r: any) => r.request().method() === "POST" && new URL(r.url()).pathname === "/login");
  await w.page.locator("form button[type=submit]").click();
  await answered;
  const says = w.page.locator("form [role=alert]"), ready = w.page.locator("form button[type=submit]:not([disabled])");
  await until(async () => !w.at().startsWith("/login") || (await ready.count() === 1 && await says.count() === 1));
  if (!w.at().startsWith("/login")) { await w.settle(); return null; }
  return (await says.innerText() as string).trim();
}
async function signedIn(who: Who, from = OFFICE) {
  const w = await device(from);
  await w.go("/login");
  const said = await tries(w, c.email(who), PASSWORD);
  if (said !== null || w.at() !== "/home") throw new Error(`${who} cannot sign in: ${said} ${w.at()}`);
  return w;
}
const times = async <T,>(n: number, run: () => Promise<T>) => { const all: T[] = []; for (let i = 0; i < n; i++) all.push(await run()); return all; };
const all = (said: unknown[], what: unknown) => said.every((s) => s === what);
/** Nothing sticks out of the window at the side. */
const fits = async (w: Window) => await w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) as boolean;
/** The sign-in library's own address, without the form. */
async function direct(w: Window, email: string, password: string) {
  const { csrfToken } = await (await w.context.request.get(`${w.site}/api/auth/csrf`)).json();
  await w.context.request.post(`${w.site}/api/auth/callback/password`, { form: { email, password, csrfToken }, maxRedirects: 0 });
  return await w.cookie() !== "";
}
const close = async (...windows: Window[]) => { for (const w of windows) await w.context.close(); };

await step("the sign-in page", 10, async (check) => {
  const already = await signedIn("ann"), w = await device();
  await w.go("/login");
  const ten = await times(10, () => tries(w, c.email("ann"), "not-the-password"));
  check("ten wrong passwords are told so", all(ten, SAYS.wrong), ten);
  const eleventh = await tries(w, c.email("ann"), PASSWORD);
  check("the eleventh has to wait, also with the right one, and is told how long and what else to do", SAYS.mail.test(eleventh ?? ""), eleventh);
  check("nobody is signed in by that", await w.cookie() === "" && w.at() === "/login", w.at());
  check("the page fits the window, and what was typed as the address is still there", await fits(w) && await w.page.locator("input[name=email]").inputValue() === c.email("ann"));
  await shot("sign-in", w);
  await w.page.locator("a[href*='mode=link']").click();
  check("the mail link that it speaks of is one click away", await w.arrives(/mode=link/) && await w.page.locator("input[name=password]").count() === 0, w.at());
  const colleague = await signedIn("bo"), elsewhere = await signedIn("ann", HOME);
  check("a colleague in the same network signs in, and so does she from another", colleague.at() === "/home" && elsewhere.at() === "/home");
  await already.go("/settings");
  check("her window that was signed in before goes on", already.at() === "/settings", already.at());
  await w.go("/login");
  const nobody = await times(10, () => tries(w, c.email("nobody"), "not-the-password")), then = await tries(w, c.email("nobody"), "not-the-password");
  check("an address without an account is told the same, at the same try", all(nobody, SAYS.wrong) && SAYS.mail.test(then ?? ""), [nobody, then]);
  check("fifteen minutes go by", await c.timePasses("account", c.email("ann"), OFFICE) === 1);
  const later = await tries(w, c.email("ann"), PASSWORD);
  check("and she signs in", later === null && w.at() === "/home", [later, w.at()]);
  await close(already, w, colleague, elsewhere);
});

await step("the sign-in library's own address", 3, async (check) => {
  const first = await device(), w = await device();
  check("signs in with the right password", await direct(first, c.email("cai"), PASSWORD));
  const said = [...await times(10, () => direct(w, c.email("cai"), "not-the-password")), await direct(w, c.email("cai"), PASSWORD)];
  check("after ten wrong ones the right one does not", all(said, false), said);
  await w.go("/login");
  const form = await tries(w, c.email("cai"), PASSWORD);
  check("and the form says that too many were wrong", SAYS.mail.test(form ?? ""), form);
  await close(first, w);
});

const offer = `/p/${c.slug("offer")}`;
/** Opens a link and types a password there: the page that comes then. */
async function opens(w: Window, path: string, password: string) {
  if (new URL(w.page.url() === "about:blank" ? w.site : w.page.url()).pathname !== path) await w.page.goto(w.site + path, { waitUntil: "load" });
  await w.page.locator("input[name=password]").fill(password);
  const [page] = await Promise.all([w.page.waitForResponse((r: any) => r.request().method() === "GET" && new URL(r.url()).pathname === path), w.page.waitForEvent("load"), w.page.locator("button[type=submit]").click()]);
  return { status: page.status() as number, says: await w.page.locator("#gate-err").count() ? (await w.page.locator("#gate-err").innerText() as string).replace(/\s+/g, " ") : null };
}
const inside = (p: { status: number; says: string | null }) => p.status === 200 && p.says === null;

await step("a link with a password", 10, async (check) => {
  const already = await device(), w = await device();
  check("the right password opens it", inside(await opens(already, offer, PASSWORD)));
  const wrong = await times(19, () => opens(w, offer, "not-the-password"));
  check("nineteen wrong ones are told so", wrong.every((p) => p.status === 401 && p.says!.includes("Wrong password")), wrong);
  await opens(w, offer, "not-the-password");
  const then = await opens(w, offer, PASSWORD);
  check("after the twentieth the right one has to wait too, and the page says how long and whom to ask", then.status === 429 && SAYS.link.test(then.says ?? "") && then.says!.includes("Too many wrong passwords.") && then.says!.includes("密码输错次数太多。"), then);
  check("the page fits the window", await fits(w));
  const lines = await w.page.locator("#gate-err").evaluate((e: HTMLElement) => {
    const zh = document.createRange(); zh.selectNodeContents(e.firstChild!);
    const [a, b, all] = [zh.getBoundingClientRect(), e.querySelector(".en")!.getBoundingClientRect(), e.getBoundingClientRect()];
    return { mark: a.left - all.left, apart: b.left - a.left, below: a.top - all.top };
  });
  check("the sentence stands beside its mark, both languages in one column", lines.mark > 18 && Math.abs(lines.apart) < 1 && lines.below < 10, lines);
  await shot("link", w);
  const anew = await device();
  const page = await anew.page.goto(SITE + offer);
  check("someone who opens it anew in that network reads the same", page.status() === 429 && SAYS.link.test((await anew.page.locator("#gate-err").innerText()).replace(/\s+/g, " ")), page.status());
  const reload = await already.page.reload();
  check("who is in already reads on", reload.status() === 200 && await already.page.locator("#gate-pw").count() === 0, reload.status());
  const customer = await device(HOME);
  check("a customer in another network gets in", inside(await opens(customer, offer, PASSWORD)));
  check("another link opens in the network that has to wait", inside(await opens(anew, `/p/${c.slug("other")}`, PASSWORD)));
  check("fifteen minutes later it opens there too", await c.timePasses("link", c.slug("offer"), OFFICE) === 1 && inside(await opens(w, offer, PASSWORD)));
  await close(already, w, anew, customer);
});

await step("the account page", 5, async (check) => {
  const w = await signedIn("dee"), other = await device(), hash = await c.hashOf("dee");
  await times(9, () => direct(other, c.email("dee"), "not-the-password"));
  const dialog = w.page.locator("dialog[open]");
  const change = async (current: string) => {
    for (const [name, value] of [["current", current], ["password", "another-1234"], ["confirm", "another-1234"]]) await dialog.locator(`input[name=${name}]`).fill(value);
    await dialog.locator("form:not([method=dialog]) button[type=submit]").click();
  };
  await w.go(ACCOUNT);
  await w.page.getByRole("button", { name: t("修改"), exact: true }).last().click();
  await dialog.waitFor();
  await change("not-the-password");
  check("a wrong current password is told so", await w.arrives(`${ACCOUNT}?pw=wrong`) && (await dialog.innerText()).includes(SAYS.current), [w.at(), await w.text()]);
  await change(PASSWORD);
  const says = await w.arrives(`${ACCOUNT}?pw=wait`) ? (await dialog.locator(".note-warn").innerText()).trim() : "";
  check("it counts with those of the sign-in page: after nine there and one here even the right one has to wait", SAYS.wait.test(says), [w.at(), says]);
  check("the page fits the window", await fits(w));
  await shot("account", w);
  check("the password is not changed", await c.hashOf("dee") === hash);
  await w.go("/home");
  check("and she stays signed in", w.at() === "/home", w.at());
  await close(w, other);
});

await step("where no mail service is set up", 2, async (check) => {
  const w = await device(OFFICE, NO_MAIL);
  await w.go("/login");
  const ten = await times(10, () => tries(w, c.email("eve"), "not-the-password"));
  check("ten wrong passwords are told so", all(ten, SAYS.wrong), ten);
  const then = await tries(w, c.email("eve"), PASSWORD);
  check("the eleventh has to wait, and no mail link is offered", SAYS.wait.test(then ?? ""), then);
  await close(w);
});

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
