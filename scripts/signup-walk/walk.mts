// Temporary: fix/signup-proof in real browsers, against a production build and a real PostgreSQL. Every browser
// takes every step.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { translate } from "../../apps/web/lib/i18n/core";
import { company, PASSWORD, type Who } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const part = `${engine}-${view}-${lang}${process.env.ROUND ?? ""}`, phone = view === "phone";
const viewport = phone ? { width: 390, height: 844 } : { width: 1366, height: 900 };
const t = (zh: string, more?: Record<string, string | number>) => translate(lang, zh, more);

// The words as they were settled, not taken from the site's own list.
const SAYS = {
  zh: {
    title: "设新密码", lead: "这是第一次用这个邮箱的登录链接进入这个账号。我们不能确定以前的密码是你设的，请设一个新密码。保存后，以前的密码作废，别的设备都要重新登录，Claude 连接也会撤销。", save: "保存并继续",
    mismatch: "两次输入的密码不一致。", over: "登录链接无效或已过期，请重新发送。", wrong: "邮箱或密码不正确。",
  },
  en: {
    title: "Set a new password", lead: "This is the first time this account is being opened with a sign-in link sent to this address. We can't be sure that the earlier password was yours, so please set a new one. Once you save, the earlier password stops working, every other device has to sign in again, and the Claude connections are revoked.", save: "Save and continue",
    mismatch: t("两次输入的密码不一致。"), over: "The sign-in link is invalid or expired. Please request a new one.", wrong: t("邮箱或密码不正确。"),
  },
}[lang];

let expected = 0, ran = 0, passed = 0, home: any, homeAt = 0;
/** On main there is no page that asks for a new password. Its parts of the walk are left out, and the windows end up where they would have. */
const MAIN = process.env.HOW === "B";
const windows: any[] = [], asks: Record<string, number> = {};
type Check = (what: string, ok: boolean, more?: unknown) => void;
const until = async (ok: () => Promise<boolean> | boolean, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const note = (what: string) => console.log(`note ${part}: ${what}`);
/** `checks` parts of the walk; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = async (name: string, checks: number, run: (check: Check) => Promise<void>) => {
  expected += checks;
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
  try { await run(check); } catch (e) { console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 1800)); }
  if (mine !== checks) console.log(`FAIL ${part}: ${name}: ${checks} checks expected, ${mine} ran`);
};
const shot = async (name: string, w: Window) => {
  const data: Buffer = await w.page.screenshot({ type: "jpeg", quality: 40 });
  appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
};
const c = await company(part, lang);
const browser = await web("playwright-core")[engine].launch({ executablePath: process.env.BROWSER || undefined });

/** A device: a browser session of its own, with nothing but its language and time zone. */
async function device() {
  const site = SITE;
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Shanghai", locale: lang === "en" ? "en-GB" : "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.route((u: URL) => u.origin !== site, (route: any) => route.abort());
  await context.addInitScript(() => { const l: string[] = (window as any).walkSaw = [`listening from ${Math.round(performance.now())}, page began at ${new Date(performance.timeOrigin).toISOString().slice(11)}`]; for (const e of ["pointermove", "pointerdown", "mousedown", "pointerup", "mouseup", "click", "submit", "invalid"]) window.addEventListener(e, (x) => l.push(`${e} on ${(x.target as Element)?.tagName} at ${Math.round(performance.now())}`), true); });
  // As text: tsx puts a helper of its own into named functions, and the browser does not have it.
  await context.addInitScript({ content: `(() => {
    const l = window.walkFocus = [], now = () => performance.timeOrigin + performance.now();
    let last = ""; const look = () => { const is = (document.hasFocus() ? "focused" : "not focused") + "/" + document.visibilityState; if (is !== last) l.push({ t: now(), what: last = is }); };
    look(); setInterval(look, 25);
    for (const e of ["focus", "blur"]) window.addEventListener(e, (x) => { if (x.target === window) l.push({ t: now(), what: e }); }, true);
  })()` });
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"]].map(([name, value]) => ({ name, value, url: site })));
  return tab(context, site);
}
async function tab(context: any, site: string) {
  const page = await context.newPage();
  page.setDefaultTimeout(process.env.HOW === "B" ? 5_000 : 20_000); // on main, parts of the walk look for a page it does not have
  page.on("pageerror", (e: Error) => note(`error in the page at ${page.url()}: ${String(e).slice(0, 300)}`));
  page.on("console", (m: any) => { if (m.type() === "error" && !/\b(400|401)\b/.test(m.text())) note(`console at ${page.url()}: ${m.text().slice(0, 300)}`); });
  page.on("framenavigated", (f: any) => { if (f === page.mainFrame() && new URL(f.url()).pathname === "/home") { home = page; homeAt = Date.now(); } });
  windows.push(page);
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
  await w.page.locator("form button[type=submit]").click({});
  await answered;
  const says = w.page.locator("form [role=alert]"), ready = w.page.locator("form button[type=submit]:not([disabled])");
  await until(async () => !w.at().startsWith("/login") || (await ready.count() === 1 && await says.count() === 1));
  if (!w.at().startsWith("/login")) { await w.settle(); return null; }
  return (await says.innerText() as string).trim();
}
async function signedIn(who: Who, password = PASSWORD) {
  const w = await device();
  await w.go("/login");
  const said = await tries(w, c.email(who), password);
  if (said !== null || w.at() !== "/home") throw new Error(`${who} cannot sign in: ${said} ${w.at()}`);
  return w;
}
/** Nothing sticks out of the window at the side. */
const fits = async (w: Window) => await w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) as boolean;
const close = async (...windows: Window[]) => { for (const w of windows) await w.context.close(); };
const NEW = "new-walk-5678";
const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** The one thing a group does differently, before the sign-in page is opened. */
async function before() {
  if (process.env.HOW === "C") await new Promise((r) => setTimeout(r, 1_000));
  if (process.env.HOW === "D" && home && !home.isClosed()) await home.goto("about:blank");
}
/** One line for a press: when it was sent, and which windows had the focus then. */
async function record(w: Window, email: string, lost: boolean, log: string[]) {
  const who = email.split("-")[0], nth = asks[who] = (asks[who] ?? 0) + 1, down = log.find((l) => l.includes('"mousedown"')), at = down ? Date.parse(down.slice(0, 24)) : 0;
  const sent = log.filter((l) => l.includes("SEND")).length, answered = log.filter((l) => l.includes("RECV") && !l.includes('"error"')).length;
  const seen = await Promise.all(windows.filter((p) => !p.isClosed()).map(async (p) => {
    const f = await p.evaluate(() => ({ began: performance.timeOrigin, l: (window as any).walkFocus ?? [] })).catch(() => ({ began: 0, l: [] }));
    const then = f.l.filter((x: any) => x.t <= at + 1), state = then.filter((x: any) => x.what.includes("/")).at(-1)?.what ?? "unknown", ev = then.filter((x: any) => !x.what.includes("/")).at(-1);
    return `${p === w.page ? "THIS" : "other"} ${new URL(p.url()).pathname} began ${Math.round(at - f.began)} before, ${state}, last ${ev ? `${ev.what} ${Math.round(at - ev.t)} before` : "none"}, after ${f.l.filter((x: any) => x.t > at + 1 && x.t < at + 400).map((x: any) => `${x.what} +${Math.round(x.t - at)}`).join(" ") || "none"}`;
  }));
  console.log(`PRESS ${process.env.HOW} ${who}${nth} ${lost ? "LOST" : "ok"} | /home reached ${homeAt ? at - homeAt : "never"} before | sent ${sent} answered ${answered} | ${seen.join(" ; ")}`);
}
/** Asks for a sign-in mail on the page the window is on, and waits for it. The link in it. When that breaks off, it says how far it came. */
async function mailed(w: Window, email: string) {
  const sent = () => lines(process.env.SENT!).filter((m) => m.to === email && m.text.includes("/callback/resend")), got = () => lines(process.env.GOT!).filter((m) => m.to === email).length;
  const before_ = sent().length, reached = got(), posts: string[] = [], start = Date.now(), isPost = (r: any) => r.method() === "POST" && new URL(r.url()).pathname === "/login", say = (what: string) => posts.push(`${what} at ${Date.now() - start}`);
  w.page.on("request", (r: any) => { if (isPost(r)) say(r.headers()["next-action"] ? "request by script" : "request by the form"); });
  w.page.on("response", (r: any) => { if (isPost(r.request())) say(`answer ${r.status()} ${r.headers()["x-action-redirect"] ?? r.headers().location ?? "no redirect"}`); });
  w.page.on("requestfailed", (r: any) => { if (isPost(r)) say(`failed: ${r.failure()?.errorText}`); });
  await w.page.locator("input[name=email]").fill(email);
  console.log(`asked ${part}`);
  const wire = process.env.DEBUG_FILE!, place = statSync(wire).size, button = w.page.locator("form button[type=submit]");
  await button.click({});
  const lost = !await until(() => w.at() === "/login?sent=1", 8_000);
  const f = openSync(wire, "r"), b = Buffer.alloc(statSync(wire).size - place); readSync(f, b, 0, b.length, place); closeSync(f);
  const all = b.toString("utf8").split("\n"), log = all.filter((l) => l.includes("Page.dispatchMouseEvent")), ids = log.map((l) => /"id":(\d+)/.exec(l)?.[1]);
  await record(w, email, lost, [...log, ...all.filter((l) => ids.some((id) => l.includes(`RECV {"id":${id},`)))]);
  if (lost) {
    console.log(`SAW ${process.env.HOW} posts ${got() - reached} mails ${sent().length - before_} ${JSON.stringify(await w.page.evaluate(() => (window as any).walkSaw))}`);
    await button.click({ delay: 80 }); console.log(`AGAIN ${process.env.HOW} ${await w.arrives("/login?sent=1") ? "went on" : "did nothing"}`);
  }
  const arrived = await w.arrives("/login?sent=1");
  if (arrived && await until(() => sent().length > before_)) return new URL(/http\S+/.exec(sent().at(-1).text)![0]);
  const page = await w.page.evaluate(() => ({ saw: (window as any).walkSaw, email: document.querySelector<HTMLInputElement>("input[name=email]")?.value, says: document.querySelector("form [role=alert]")?.textContent, waiting: document.querySelector<HTMLButtonElement>("form button[type=submit]")?.disabled, alive: Object.keys(document.querySelector("form") ?? {}).some((k) => k.startsWith("__reactProps")) })).catch(String);
  throw new Error(`${sent().length > before_ ? "the mail was sent and the page did not go on" : arrived ? "the page went on and no mail came" : "no mail, and the page did not go on"}: ${email}, ${w.at()}; posts that reached the site: ${got() - reached}; in the browser: ${posts.join(", ") || "no request"}; ${JSON.stringify(page)}`);
}
const linkTo = async (email: string) => { const w = await device(); await before(); await w.go("/login?mode=link"); const link = await mailed(w, email); await close(w); return link; };
const path = (u: URL) => u.pathname + u.search;
/** The page that asks for a new password, in the settled words. */
async function asksForNew(w: Window) {
  if (MAIN) return { ok: false, more: ["not on main"] };
  const title = await w.page.locator("h1").innerText(), lead = await w.page.locator(".lead").count() ? await w.page.locator(".lead").innerText() : "", button = await w.page.locator("button").allInnerTexts();
  return { ok: title === SAYS.title && lead === SAYS.lead && same(button, [SAYS.save]), more: [w.at().slice(0, 60), title, lead, button] };
}
async function fill(w: Window, password: string, confirm = password) {
  await w.page.locator("input[name=password]").fill(password);
  await w.page.locator("input[name=confirm]").fill(confirm);
}
const save = (w: Window) => w.page.locator("button[type=submit]").click();
/** Whether Claude's connection of this person still opens the site. */
const connected = async (w: Window, who: Who) => (await w.context.request.post(`${SITE}/api/mcp`, { headers: { authorization: c.bearer(who), accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status() as number;
const stays = async (w: Window) => { await w.go("/home"); return w.at() === "/home"; };

const other = await signedIn("ann");
let link = await linkTo(c.email("ann"));

await step("the link is opened and nothing is saved", 9, async (check) => {
  const before = await c.user("ann"), w = await device();
  const asked: string[] = [];
  w.page.on("request", (r: any) => asked.push(r.url()));
  const page = await w.page.goto(link.href, { waitUntil: "load" });
  const says = await asksForNew(w);
  check("it asks for a new password, and says why and what saving does", page.status() === 200 && says.ok, says.more);
  check("the page fits the window", await fits(w));
  await shot("new-password", w);
  const headers = await page.allHeaders();
  check("it is kept nowhere and tells no other page its address", /no-store/.test(headers["cache-control"]) && headers["referrer-policy"] === "no-referrer", headers);
  check("it loads nothing", asked.filter((u) => u !== link.href && !u.endsWith("/favicon.ico")).length === 0, asked);
  check("nobody is signed in", await w.cookie() === "");
  await w.page.goto(link.href, { waitUntil: "load" });
  check("the account is as it was", same(await c.user("ann"), before));
  const old = await signedIn("ann");
  check("the earlier password signs in", old.at() === "/home", old.at());
  check("the other device goes on", await stays(other), other.at());
  check("Claude's connection goes on", await connected(w, "ann") === 200, await connected(w, "ann"));
  await close(w, old);
});

await step("the new password is saved", 10, async (check) => {
  const w = await device();
  if (MAIN) {
    await w.go(path(link));
    await w.go("/login"); await tries(w, c.email("ann"), PASSWORD);
    await other.context.clearCookies(); await other.go("/login");
    await tries(other, c.email("ann"), NEW); await tries(other, c.email("ann"), PASSWORD);
  } else {
  await w.go(path(link));
  check("a link that was opened before still opens the page", (await asksForNew(w)).ok);
  await fill(w, NEW, "something-else");
  await save(w);
  await w.page.locator("[role=alert]").waitFor();
  check("two different passwords are told so on the same page", (await w.page.locator("[role=alert]").innerText()) === SAYS.mismatch && (await asksForNew(w)).ok && await fits(w));
  await shot("mismatch", w);
  await fill(w, NEW);
  await save(w);
  check("saving leads into the product, signed in", await w.arrives("/home") && await w.cookie() !== "", w.at());
  check("the other device is signed out", !await stays(other) && other.at().startsWith("/login"), other.at());
  check("Claude's connection is revoked", await connected(w, "ann") === 401, await connected(w, "ann"));
  const old = await tries(other, c.email("ann"), PASSWORD);
  check("the earlier password is refused", old === SAYS.wrong, old);
  const now = await tries(other, c.email("ann"), NEW);
  check("the new one signs in", now === null && other.at() === "/home", [now, other.at()]);
  }
  const again = await device();
  await again.go(path(link));
  check("the link is used up, and the page says to ask for a new one", again.at().startsWith("/login") && (await again.text()).includes(SAYS.over), [again.at(), await again.text()]);
  await again.go(path(await linkTo(c.email("ann"))));
  check("the next link leads straight in", again.at() === "/home", again.at());
  check("and the devices stay signed in", await stays(w) && await stays(other), [w.at(), other.at()]);
  await close(w, again);
});

await step("who goes straight in", 3, async (check) => {
  const w = await device(), confirmed = await signedIn("cai"), v = await device();
  await w.go(path(await linkTo(c.email("bo"))));
  check("someone without a password", w.at() === "/home" && (await c.user("bo")).passwordHash === null, w.at());
  await v.go(path(await linkTo(c.email("cai"))));
  check("someone whose address was confirmed", v.at() === "/home", v.at());
  check("whose other device and connection go on", await stays(confirmed) && await connected(v, "cai") === 200, confirmed.at());
  await close(w, v, confirmed);
});

await step("from an invitation", 4, async (check) => {
  const w = await device();
  await w.go(c.invitation);
  await before();
  await w.page.locator("a[href*='mode=link']").click();
  await w.arrives(/mode=link/);
  const mail = await mailed(w, c.email("dee"));
  await w.go(path(mail));
  check("the link asks for a new password", (await asksForNew(w)).ok, w.at());
  if (!MAIN) { await fill(w, NEW); await save(w); }
  check("saving leads back to the invitation", await w.arrives(c.invitation), w.at());
  await shot("invitation", w);
  await w.page.locator("input[name=myName] >> xpath=ancestor::form").locator("button[type=submit]").click();
  check("which lets them in", await w.arrives("/home"), w.at());
  check("signed in", await w.cookie() !== "");
  await close(w);
});

await step("after a change of address", 3, async (check) => {
  const w = await device();
  await w.go(c.move);
  await w.page.locator("button[type=submit]").click();
  await until(async () => (await c.user("eve")).email === c.email("eve2"));
  check("the button changes the address and does not confirm it", (await c.user("eve")).email === c.email("eve2") && (await c.user("eve")).emailVerified === null);
  await w.go("/login");
  check("the password goes on working", await tries(w, c.email("eve2"), PASSWORD) === null, w.at());
  const v = await device();
  await v.go(path(await linkTo(c.email("eve2"))));
  check("the first link to the new address asks for a new password", (await asksForNew(v)).ok, v.at());
  await close(w, v);
});

await step("the button is pressed twice", 1, async (check) => {
  const w = await device();
  await w.go(path(await linkTo(c.email("fay"))));
  if (MAIN) return;
  await fill(w, NEW);
  await w.page.locator("button[type=submit]").dblclick();
  check("it ends inside, and was saved once", await w.arrives("/home") && await w.cookie() !== "" && (await c.user("fay")).sessionVersion === 1, [w.at(), (await c.user("fay")).sessionVersion]);
  await close(w);
});

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
