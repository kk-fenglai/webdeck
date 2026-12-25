// Temporary: fix/password-signout in real browsers, against a production build and a real PostgreSQL. Chromium takes every step, Firefox and
// WebKit those that are not `more`.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { translate } from "../../apps/web/lib/i18n/core";
import { start } from "./harness.mts";
import { account, company, moveAddress, PASSWORD, stored, type Who } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const SITE = process.env.SITE ?? "http://localhost:3000", COOKIE = "authjs.session-token", ACCOUNT = "/settings/account";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const part = `${engine}-${view}-${lang}`, phone = view === "phone", everything = engine === "chromium";
const viewport = phone ? { width: 390, height: 844 } : { width: 1366, height: 900 };
const t = (zh: string, more?: Record<string, string | number>) => translate(lang, zh, more);

// The words as they were settled, not taken from the site's own list.
const SAYS = {
  zh: { dialog: "保存后，其他设备都要重新登录，这台设备不用。", changed: "密码已经改好，但这台设备没能重新登录。请用新密码登录。", saved: "已保存。", wrong: "当前密码不正确。", short: "新密码至少 8 位。", mismatch: "两次输入的新密码不一致。", refused: "请求失败（401）" },
  en: { dialog: "Once you save, every other device has to sign in again. This one stays signed in.", changed: "Your password has been changed, but this device could not be signed in again. Please sign in with the new password.", saved: t("已保存。"), wrong: t("当前密码不正确。"), short: t("新密码至少 {n} 位。", { n: 8 }), mismatch: t("两次输入的新密码不一致。"), refused: "Request failed (401)" },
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
const more = async (...args: Parameters<typeof step>) => { if (everything) await step(...args); };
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
  page.setDefaultTimeout(20_000);
  page.on("dialog", (d: any) => { note(`the browser asks: ${d.type()} ${d.message()}`); void d.accept(); });
  const settle = () => page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  const go = async (path: string) => { await page.goto(SITE + path, { waitUntil: "load", timeout: 60_000 }); await settle(); };
  const at = () => { const u = new URL(page.url()); return u.pathname + u.search; };
  const arrives = async (path: string | RegExp) => { const ok = await until(() => (typeof path === "string" ? at() === path : path.test(at()))); await settle(); return ok; };
  const text = async () => (await page.locator("body").innerText() as string).replace(/\s+/g, " ");
  const cookie = async () => ((await context.cookies(SITE)) as { name: string; value: string }[]).find((x) => x.name === COOKIE)?.value ?? "";
  return { context, page, go, at, arrives, settle, text, cookie, reload: async () => { await page.reload({ waitUntil: "load" }); await settle(); } };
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
async function signedIn(who: Who, password = PASSWORD) {
  const w = await device();
  await w.go("/login");
  await fillIn(w, c.email(who), password);
  if (!await w.arrives("/home")) throw new Error(`${who} cannot sign in: ${w.at()} ${await w.text()}`);
  return w;
}
/** Whether this window opens a page of someone signed in. */
const isIn = async (w: Window) => { await w.go(ACCOUNT); return w.at() === ACCOUNT; };
const isOut = async (w: Window) => { await w.go(ACCOUNT); return w.at() === loginFor(ACCOUNT); };

const dialogOf = (w: Window) => w.page.locator("dialog[open]");
/** Opens the password dialog of the account page; its button is the last with that name. */
async function openDialog(w: Window, first = false) {
  await w.go(ACCOUNT);
  await w.page.getByRole("button", { name: t(first ? "设置" : "修改"), exact: true }).last().click();
  await dialogOf(w).waitFor();
}
async function save(w: Window, current: string | null, password: string, confirm = password) {
  const d = dialogOf(w);
  if (current !== null) await d.locator("input[name=current]").fill(current);
  await d.locator("input[name=password]").fill(password);
  await d.locator("input[name=confirm]").fill(confirm);
  await d.locator("button[type=submit]").click();
}
async function change(w: Window, current: string | null, password: string) {
  await openDialog(w, current === null);
  await save(w, current, password);
  return w.arrives(`${ACCOUNT}?saved=password`);
}
/** Whether all of an element's words can be seen: inside the window and the dialog around it, with nothing cut off and nothing on top. */
const allSeen = (line: any): Promise<{ ok: boolean; why: unknown }> => line.evaluate((p: HTMLElement) => {
  const range = document.createRange();
  range.selectNodeContents(p);
  const around = [p.closest("dialog"), document.documentElement].filter((e) => e !== null).map((e) => (e === document.documentElement ? new DOMRect(0, 0, innerWidth, innerHeight) : e.getBoundingClientRect()));
  const lines = [...range.getClientRects()].map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, ...(() => {
    const on = [r.left + 2, (r.left + r.right) / 2, r.right - 2].every((x) => { const e = document.elementFromPoint(x, (r.top + r.bottom) / 2); return !!e && (e === p || p.contains(e)); });
    return { on, inside: around.every((a) => r.left >= a.left && r.right <= a.right && r.top >= a.top && r.bottom <= a.bottom) };
  })() }));
  const cut = p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1;
  return { ok: lines.length > 0 && !cut && lines.every((l) => l.on && l.inside) && document.documentElement.scrollWidth <= innerWidth + 1, why: { cut, lines, wide: document.documentElement.scrollWidth } };
});
/** Asks the site for something from inside the window's page, as its own scripts do, and gives the status. */
const statusOf = (w: Window, path: string) => w.page.evaluate((p: string) => fetch(p, { cache: "no-store" }).then((r) => r.status), path) as Promise<number>;
async function claude() {
  const res = await fetch(`${SITE}/api/mcp`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${c.token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  const json = await res.json().catch(() => null);
  return { status: res.status, tools: (json?.result?.tools?.length ?? 0) as number };
}

const NEW = "walk-only-5678", THIRD = "walk-only-9012", BACK = `${c.slides}?tab=analytics`, PAGE_LOCK = `/api${c.eva.page}/lock`;
const a = await signedIn("ann"), b = await signedIn("ann");
const before = await claude(), bCookie = await b.cookie();

await step("the dialog", 3, async (check) => {
  await openDialog(a);
  const line = dialogOf(a).getByText(SAYS.dialog, { exact: true });
  check("says what happens to the other devices, in the words that were settled", await line.count() === 1, await dialogOf(a).innerText());
  const seen = await allSeen(line);
  check("all of that sentence can be seen", seen.ok, seen.why);
  const buttons = await allSeen(dialogOf(a).locator("button[type=submit]"));
  check("and the button below", buttons.ok, buttons.why);
  await shot("dialog", a);
});

await step("the device that changes the password", 4, async (check) => {
  await b.go(BACK);
  const was = await a.cookie();
  await save(a, PASSWORD, NEW);
  check("comes back to its account page, which says that it is saved", await a.arrives(`${ACCOUNT}?saved=password`) && (await a.text()).includes(SAYS.saved), [a.at(), await a.text()]);
  if (await dialogOf(a).count()) note("the dialog is still open over the page that says it is saved");
  await shot("saved", a);
  const now = await account(c.id("ann"));
  check("has a new sign-in, and the account is at version 1", await a.cookie() !== "" && await a.cookie() !== was && now.sessionVersion === 1, now.sessionVersion);
  await a.reload();
  const stays = a.at() === `${ACCOUNT}?saved=password`;
  await a.go("/home");
  check("is still signed in after a reload and on another page", stays && a.at() === "/home", a.at());
  check("may still use the site's interfaces", await statusOf(a, `/api${c.eva.page}/lock`) !== 401);
});

await step("the other device", 6, async (check) => {
  const gone: string[] = [];
  b.page.on("framenavigated", (f: any) => { if (f === b.page.mainFrame()) { const u = new URL(f.url()); gone.push(u.pathname + u.search); } });
  // Next writes the address it has loaded into the history once more, which is an event but no load: the documents asked for are counted
  const loads: string[] = [];
  b.page.on("request", (r: any) => { if (r.isNavigationRequest() && r.frame() === b.page.mainFrame()) { const u = new URL(r.url()); loads.push(u.pathname + u.search); } });
  await b.reload();
  await new Promise((r) => setTimeout(r, 1500));
  const once = same(loads, [BACK, loginFor(BACK)]) && gone.every((p) => p === loginFor(BACK));
  check("gets the sign-in page once at its next click, and stays there", b.at() === loginFor(BACK) && once && await b.page.locator("p[role=alert]").count() === 0, [b.at(), loads, gone]);
  await shot("signed-out", b);
  const renewed = await b.page.evaluate(() => fetch("/api/auth/session").then((r) => r.status)) as number;
  await b.go("/home");
  check("does not get in by having its cookie renewed", renewed === 200 && await b.cookie() !== bCookie && AT_LOGIN.test(b.at()), [renewed, b.at()]);
  check("gets 401 from the site's interfaces", await statusOf(b, PAGE_LOCK) === 401, await statusOf(b, PAGE_LOCK));
  await b.go(loginFor(BACK));
  await fillIn(b, c.email("ann"), PASSWORD);
  await b.page.locator("p[role=alert]").waitFor();
  check("does not get in with the old password", AT_LOGIN.test(b.at()) && await b.page.locator("p[role=alert]").innerText() === t("邮箱或密码不正确。"), [b.at(), await b.text()]);
  await fillIn(b, c.email("ann"), NEW);
  check("comes back to its page with the new one", await b.arrives(BACK), b.at());
  check("and the first device is still signed in too", await isIn(a) && await isIn(b), [a.at(), b.at()]);
});

await step("the old cookie, taken along to another browser", 2, async (check) => {
  const w = await device(bCookie);
  check("opens no page", await isOut(w), w.at());
  check("and gets 401 from the site's interfaces", await statusOf(w, PAGE_LOCK) === 401);
  await w.context.close();
});

await step("Claude's connection", 2, async (check) => {
  const after = await claude();
  check("answers as before the change", before.status === 200 && before.tools > 0 && same(after, before), [before, after]);
  check("and is still listed on the account page", await isIn(a) && (await a.text()).includes("laptop"), await a.text());
});

await step("a sign-in from before versions, made by main's code", 4, async (check) => {
  const main = await start(process.env.MAIN_TREE!, "pg");
  const older = await device((await main.login(c.email("ola"), PASSWORD)).session);
  check("is still signed in", await isIn(older), older.at());
  const w = await signedIn("ola");
  check("until the password is changed on another device", await change(w, PASSWORD, NEW) && await isOut(older), [w.at(), older.at()]);
  const late = await device((await main.login(c.email("ola"), NEW)).session);
  check("and one made after that change has to sign in once more", await isOut(late), late.at());
  await fillIn(late, c.email("ola"), NEW);
  check("which works", await late.arrives(ACCOUNT), late.at());
  main.stop();
  for (const x of [older, w, late]) await x.context.close();
});

await more("studios that are open while the password is changed", 11, async (check) => {
  const words = `Typed before the change ${part}`, asked = `Ask typed before the change ${part}`, unsent = `Not sent yet ${part}`;
  const id = { slides: c.eva.slides.split("/")[2], page: c.eva.page.split("/")[2] };
  const e = await signedIn("eva"), second = await tab(e.context), typing = await signedIn("eva"), chat = await tab(typing.context), waiting = await tab(typing.context);
  const tools = async (w: Window) => { if (phone) await w.page.locator(`header button[aria-label="${t("工具")}"]`).click(); };
  const box = (w: Window) => w.page.locator(`textarea[aria-label="${t("第 {n} 页", { n: 1 })}"]`), composer = (w: Window) => w.page.locator("form[aria-busy] textarea");
  await second.go("/dashboard");
  await typing.go(`${c.eva.slides}?tab=text`);
  await tools(typing);
  await chat.go(c.eva.page);
  await tools(chat);
  await waiting.go(c.eva.slides);
  await tools(waiting);
  await composer(waiting).fill(unsent);
  const was = { slides: await stored(id.slides, c.org.id), page: await stored(id.page, c.org.id) };
  check("the password is changed in the first of two tabs, and the second goes on", await change(e, PASSWORD, NEW) && await isIn(second), [e.at(), second.at()]);

  await box(typing).fill(`# Cups\n\n${words}`);
  const left = await typing.arrives(AT_LOGIN);
  await shot("typed-text", typing);
  note(`text typed into the slides: the window is then at ${typing.at()}`);
  check("text typed into the slides leads to the sign-in page", left && typing.at().includes(encodeURIComponent(c.eva.slides)), [typing.at(), (await typing.text()).slice(0, 400)]);
  check("and is not saved", (await stored(id.slides, c.org.id)).markdown === was.slides.markdown);

  await composer(chat).fill(asked);
  await chat.page.locator(`form[aria-busy] button[aria-label="${t("发送")}"]`).click();
  const told = await until(async () => (await chat.text()).includes(SAYS.refused));
  await shot("sent-request", chat);
  note(`a request sent to the AI: ${(await chat.page.locator(`section[aria-label="${t("对话")}"]`).innerText()).replace(/\s+/g, " ").slice(0, 300)}`);
  check("a request sent to the AI is refused, says so, and its words are still there", told && (await chat.text()).includes(asked), (await chat.text()).slice(0, 600));
  await chat.page.locator("form[aria-busy] input[type=file]").setInputFiles({ name: "terms.txt", mimeType: "text/plain", buffer: Buffer.from("45 days") });
  const chip = chat.page.locator("span", { hasText: "terms.txt" }).locator("[role=status]").first();
  await chip.waitFor();
  await shot("upload", chat);
  note(`a file added: ${await chip.innerText()}`);
  check("a file added is refused, and says why", (await chip.innerText()).length > 0);
  check("the server has neither the request nor the file", same(await stored(id.page, c.org.id), was.page), [was.page, await stored(id.page, c.org.id)]);

  if (!AT_LOGIN.test(typing.at())) await typing.reload();
  await fillIn(typing, c.email("eva"), NEW);
  const returned = await typing.arrives(new RegExp(`^${c.eva.slides}`));
  if (!await box(typing).count()) await typing.go(`${c.eva.slides}?tab=text`);
  await tools(typing);
  const saved = await until(async () => (await stored(id.slides, c.org.id)).markdown.includes(words));
  await shot("typed-text-back", typing);
  check("after signing in, that window is back at the slides, and the typed text is there", returned && (await box(typing).inputValue()).includes(words), [typing.at(), await box(typing).inputValue()]);
  check("and is saved now", saved, (await stored(id.slides, c.org.id)).markdown);

  // the tabs of this device share its sign-in, so they are in again; each has kept its own words
  await chat.reload();
  await tools(chat);
  check("the request is in the box again after a reload", (await composer(chat).inputValue()).includes(asked), await composer(chat).inputValue());
  await waiting.reload();
  await tools(waiting);
  check("so are words that were never sent", (await composer(waiting).inputValue()).includes(unsent), await composer(waiting).inputValue());
  check("and nothing was sent by itself", (await stored(id.page, c.org.id)).messages === was.page.messages && (await stored(id.slides, c.org.id)).messages === was.slides.messages);
  for (const x of [e, typing]) await x.context.close();
});

await more("a password that is not taken", 4, async (check) => {
  const w = await signedIn("tom"), other = await signedIn("tom");
  for (const [what, says, current, password, confirm] of [["wrong", SAYS.wrong, "not-the-password", NEW, NEW], ["mismatch", SAYS.mismatch, PASSWORD, NEW, THIRD], ["short", SAYS.short, PASSWORD, "short", "short"]]) {
    await openDialog(w);
    // the browser holds back a short one by itself; this is what the site says when it does not
    if (what === "short") await dialogOf(w).locator("input[minlength]").evaluateAll((all: Element[]) => all.forEach((i) => i.removeAttribute("minlength")));
    await save(w, current, password, confirm);
    check(`${what}: the dialog is open again and says why`, await w.arrives(`${ACCOUNT}?pw=${what}`) && (await dialogOf(w).innerText()).includes(says), [w.at(), await w.text()]);
  }
  check("nobody is signed out", await isIn(w) && await isIn(other) && (await account(c.id("tom"))).sessionVersion === null, [w.at(), other.at()]);
  for (const x of [w, other]) await x.context.close();
});

/** Asks for a sign-in link and opens it in this window. */
async function byLink(who: Who, seen: string[]) {
  const w = await device();
  await w.go("/login?mode=link");
  await w.page.locator("input[name=email]").fill(c.email(who));
  await w.page.locator("form button[type=submit]").click();
  await w.arrives("/login?sent=1");
  let link = "";
  await until(async () => { link = (await mailTo(c.email(who), "/api/auth/callback/resend")).match(/http\S+/)?.[0] ?? ""; return link !== "" && !seen.includes(link); });
  seen.push(link);
  await w.go(link.replace(SITE, ""));
  if (w.at() !== "/home") throw new Error(`the link leads to ${w.at()}`);
  return w;
}
await more("a first password, on an account that signs in by mail link", 4, async (check) => {
  const links: string[] = [], w = await byLink("noa", links), other = await byLink("noa", links);
  await openDialog(w, true);
  const seen = await allSeen(dialogOf(w).getByText(SAYS.dialog, { exact: true }));
  check("the dialog says the same, and all of it can be seen", seen.ok, seen.why);
  await shot("first-password", w);
  await save(w, null, NEW);
  check("this device stays signed in", await w.arrives(`${ACCOUNT}?saved=password`) && await isIn(w), w.at());
  const out = await isOut(other);
  await fillIn(other, c.email("noa"), NEW);
  check("the other one has to sign in, and does so with the password", out && await other.arrives(ACCOUNT), other.at());
  const third = await byLink("noa", links);
  check("a mail link still signs in", await isIn(third) && await isIn(w), third.at());
  for (const x of [w, other, third]) await x.context.close();
});

await more("the password is changed, but this device cannot be signed in again", 4, async (check) => {
  const w = await signedIn("kim"), other = await signedIn("kim"), moved = c.email("kim-moved"), over = await moveAddress(c.id("kim"), moved);
  await openDialog(w);
  await save(w, PASSWORD, NEW);
  const there = await w.arrives(AT_LOGIN).finally(over), line = w.page.locator("p[role=alert]");
  check("the sign-in page says so, in the words that were settled", there && await line.innerText() === SAYS.changed, [w.at(), await w.text()]);
  const seen = await allSeen(line);
  check("all of that sentence can be seen", seen.ok, seen.why);
  await shot("changed-but-out", w);
  await fillIn(w, moved, NEW);
  check("the new password leads back to the account page", await w.arrives(ACCOUNT), w.at());
  check("the other device is out", await isOut(other), other.at());
  for (const x of [w, other]) await x.context.close();
});

await more("the rest of signing in and out", 5, async (check) => {
  const w = await signedIn("max"), other = await signedIn("max"), next = c.email("max-new");
  await openDialogOfEmail(w);
  await dialogOf(w).locator("input[name=email]").fill(next);
  await dialogOf(w).locator("input[name=current]").fill(PASSWORD);
  await dialogOf(w).locator("button[type=submit]").click();
  await w.arrives(`${ACCOUNT}?em=sent`);
  const link = (await mailTo(next, "confirm-email?token=")).match(/http\S+/)?.[0] ?? "", visitor = await device();
  await visitor.go(link.replace(SITE, ""));
  await visitor.page.locator("form button").click();
  await until(async () => (await account(c.id("max"))).email === next);
  check("a new sign-in address signs nobody out", (await account(c.id("max"))).email === next && await isIn(w) && await isIn(other), [w.at(), other.at()]);
  await w.go("/home");
  if (phone) await w.page.getByRole("button", { name: t("打开菜单"), exact: true }).click();
  await w.page.locator("button[aria-expanded]:visible", { hasText: t("管理员") }).last().click();
  await w.page.getByRole("button", { name: t("退出"), exact: true }).click();
  check("signing out leads to the sign-in page", await w.arrives("/login") && await isOut(w), w.at());
  check("and leaves the other device signed in", await isIn(other), other.at());

  const invited = `/onboarding?invite=${c.id("invite")}`;
  await visitor.go(`/login?${new URLSearchParams({ mode: "register", next: invited })}`);
  for (const [name, value] of [["email", c.email("newcomer")], ["name", "Newcomer Li"], ["password", PASSWORD], ["confirm", PASSWORD]]) await visitor.page.locator(`input[name=${name}]`).fill(value);
  await visitor.page.locator("form button[type=submit]").click();
  check("registering signs in and goes on to the invitation", await visitor.arrives(invited), [visitor.at(), await visitor.text()]);
  await visitor.page.locator("form button[type=submit]").click();
  check("which is accepted", await visitor.arrives("/home"), [visitor.at(), await visitor.text()]);
  for (const x of [w, other, visitor]) await x.context.close();
});
async function openDialogOfEmail(w: Window) {
  await w.go(ACCOUNT);
  await w.page.getByRole("button", { name: t("修改"), exact: true }).first().click();
  await dialogOf(w).waitFor();
}

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
