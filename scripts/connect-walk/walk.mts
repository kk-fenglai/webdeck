// Temporary: letting an AI app in by signing in (feat/login-connect), in a real browser, with the official MCP Inspector as the
// app. Made-up people; what a browser asks of any other site ends at a proxy here.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { appendFileSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { db } from "../../apps/web/lib/db/index";
import { members, orgs, users } from "../../apps/web/lib/db/schema";
import { translate } from "../../apps/web/lib/i18n/core";
import { hashUserPassword } from "../../apps/web/lib/password";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const engine = process.argv[2] as "chromium" | "firefox" | "webkit", n = ["chromium", "firefox", "webkit"].indexOf(engine);
const SITE = "http://localhost:3000", MCP = `${SITE}/api/mcp`, CALLBACK = `http://127.0.0.1:${6300 + n}/callback`, HOME = mkdtempSync(`${tmpdir()}/inspector-`);
const LIN = `lin-${engine}@example.com`, NEW = `new-${engine}@example.com`, PASSWORD = "right-1234";
let ran = 0, passed = 0;
const check = (what: string, ok: unknown, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${engine}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 700)); };
const step = async (name: string, run: () => Promise<void>) => { try { await run(); } catch (e) { ran++; console.log(`FAIL ${engine}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900)); } };
const t = (s: string, v?: any) => translate("zh", s, v);

const outside: string[] = [];
const proxy = createServer((_q, r) => r.writeHead(502).end()).on("connect", (q, socket) => { outside.push(String(q.url)); socket.end("HTTP/1.1 502 no\r\n\r\n"); });
await new Promise<void>((done) => proxy.listen(6400 + n, "127.0.0.1", done));
const browser = await web("playwright-core")[engine].launch({ proxy: { server: `http://127.0.0.1:${6400 + n}`, bypass: "localhost,127.0.0.1" } });

await db.insert(users).values({ id: `lin-${engine}`, email: LIN, name: "Lin", passwordHash: await hashUserPassword(PASSWORD), emailVerified: new Date() });
await db.insert(orgs).values([{ id: `a-${engine}`, slug: `a-${engine}`, name: "凯越橱柜" }, { id: `b-${engine}`, slug: `b-${engine}`, name: "Harbor Trading" }]);
await db.insert(members).values(["a", "b"].map((o) => ({ orgId: `${o}-${engine}`, userId: `lin-${engine}`, role: "admin" as const })));

async function person(phone = false, lang = "zh") {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, locale: "zh-CN", timezoneId: "Asia/Shanghai" });
  await context.addCookies([{ name: "lang", value: lang, url: SITE }]);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const left: string[] = [], blocked: string[] = [];
  page.on("request", (r: any) => { if (r.isNavigationRequest() && !r.url().startsWith(SITE)) left.push(r.url()); });
  page.on("console", (m: any) => { if (/Content Security Policy|form-action|Refused/i.test(m.text())) blocked.push(m.text().slice(0, 300)); });
  page.on("dialog", (d: any) => void d.accept());
  return { page, left, blocked, context };
}
const shot = async (page: any, name: string, part?: any) => {
  if (engine === "firefox") return;
  const data: Buffer = await (part ?? page).screenshot({ type: "jpeg", quality: 60, ...(part ? {} : { fullPage: true }) });
  appendFileSync(`/tmp/shots-${engine}.txt`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${engine}-${name} ${i} ${d}\n`).join(""));
};
const until = async (ok: () => unknown, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 80)); } return false; };
const press = (page: any, name: string) => page.getByRole("button", { name: t(name), exact: true }).click();
async function signIn(page: any, email: string, password: string) {
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[name=password]").fill(password);
  await press(page, "登录");
}

/** Runs the Inspector. `url` is the address it asks a person to open, `done` what it said in the end. */
function inspector(...args: string[]) {
  const child = spawn("npx", ["--no-install", "mcp-inspector", "--cli", "--server-url", MCP, "--transport", "http", "--client-metadata-url", "https://claude.ai/oauth/claude-code-client-metadata", "--callback-url", CALLBACK, "--format", "json", "--oauth-debug", ...args],
    { cwd: process.env.INSPECTOR_DIR, env: { ...process.env, HOME, NO_COLOR: "1", MCP_AUTO_OPEN_ENABLED: "true", BROWSER: "/bin/true" } });
  let out = "", err = "";
  child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { err += d; });
  const timer = setTimeout(() => child.kill(), 90_000);
  const done = new Promise<{ code: number | null; out: string; err: string }>((r) => child.on("close", (code) => { clearTimeout(timer); r({ code, out, err }); }));
  const url = async () => { let at: string | undefined; await until(() => (at = err.match(/navigate to: (\S+)/)?.[1]), 40_000); if (!at) throw new Error(`no address: ${err.slice(-600)}`); return at; };
  return { done, url };
}
const uses = (...args: string[]) => inspector("--stored-auth-only", ...args).done;
const textOf = (out: string) => { const r = JSON.parse(out); return JSON.parse((r.result ?? r).content[0].text); };

const me = await person();
await step("sign in, allow, use", async () => {
  const app = inspector("--method", "tools/list"), at = await app.url(), asked = new URL(at);
  check("the Inspector found the sign-in page and asks as the app itself, with PKCE, for our address", at.startsWith(`${SITE}/connect?`) && asked.searchParams.get("client_id")!.startsWith("https://claude.ai/") && asked.searchParams.get("code_challenge_method") === "S256" && asked.searchParams.get("resource") === MCP, at);
  await me.page.goto(at);
  check("signed out: the sign-in page first", new URL(me.page.url()).pathname === "/login", me.page.url());
  await signIn(me.page, LIN, PASSWORD);
  await me.page.getByRole("button", { name: t("同意并连接"), exact: true }).waitFor();
  check("back on /connect with the whole request", [...asked.searchParams].filter(([k]) => new URL(me.page.url()).searchParams.get(k) !== asked.searchParams.get(k)).every(([k]) => k === "scope" || k === "prompt"), [me.page.url(), at]);
  const words = await me.page.evaluate(() => document.body.innerText);
  for (const w of ["把 Claude Code 连接到 Allpage", LIN, "删除你自己建的网页", `127.0.0.1:${6300 + n}`]) check(`the page says ${w}`, words.includes(w), words);
  await shot(me.page, "consent-code");
  await press(me.page, "同意并连接");
  const { code, out, err } = await app.done;
  check("Allow leads back to the app on this computer, and it gets its tools", code === 0 && out.includes("create_page"), { code, out: out.slice(0, 300), err: err.slice(-900) });
  check("the browser stopped nothing", !me.blocked.length, me.blocked);
  const made = await uses("--method", "tools/call", "--tool-name", "create_page", "--tool-args-json", JSON.stringify({ kind: "page", title: "Offer", html: "<!DOCTYPE html><html><head><title>Offer</title></head><body><h1>Offer 42</h1></body></html>" }));
  const { id } = textOf(made.out);
  const read = await uses("--method", "tools/call", "--tool-name", "read_page", "--tool-args-json", JSON.stringify({ id }));
  check("it makes a page and reads it back", read.out.includes("Offer 42"), read);
});

await step("the settings, and disconnecting", async () => {
  await me.page.goto(`${SITE}/settings/account`);
  const row = me.page.getByText("Claude Code", { exact: false }).first();
  await row.waitFor();
  await shot(me.page, "settings", me.page.locator("section", { hasText: t("连接 AI 应用") }).last());
  await press(me.page, "断开");
  check("the row goes", await until(async () => !(await me.page.getByRole("button", { name: t("断开"), exact: true }).count())));
  const after = await uses("--method", "tools/list");
  check("and the app is out at once, also with its refresh token", after.code !== 0 && !after.out.includes("create_page"), after);
});

await step("a new password ends it", async () => {
  const app = inspector("--relogin", "--method", "tools/list");
  await me.page.goto(await app.url());
  await press(me.page, "同意并连接");
  check("connected again, already signed in", (await app.done).code === 0);
  await me.page.goto(`${SITE}/settings/account?pw=none`);
  const form = me.page.locator("form", { has: me.page.locator("input[name=confirm]") });
  await form.locator("input[name=current]").fill(PASSWORD);
  await form.locator("input[name=password]").fill("new-password-1");
  await form.locator("input[name=confirm]").fill("new-password-1");
  await form.getByRole("button", { name: t("修改密码"), exact: true }).click();
  await until(() => me.page.url().includes("saved=password"));
  check("the password is changed", me.page.url().includes("saved=password"), me.page.url());
  const after = await uses("--method", "tools/list");
  check("and the app is out at once", after.code !== 0 && !after.out.includes("create_page"), after);
});

await step("at another address that leads here too", async () => {
  const child = spawn("npx", ["--no-install", "mcp-inspector", "--cli", "--server-url", MCP.replace("localhost", "127.0.0.1"), "--transport", "http", "--client-metadata-url", "https://claude.ai/oauth/claude-code-client-metadata", "--callback-url", CALLBACK, "--method", "tools/list"], { cwd: process.env.INSPECTOR_DIR, env: { ...process.env, HOME, NO_COLOR: "1", MCP_AUTO_OPEN_ENABLED: "true", BROWSER: "/bin/true" } });
  let said = "";
  child.stdout.on("data", (d) => { said += d; }); child.stderr.on("data", (d) => { said += d; });
  const timer = setTimeout(() => child.kill("SIGKILL"), 30_000), code = await new Promise((r) => child.on("close", r));
  clearTimeout(timer);
  check("the Inspector shows which address to use, and asks nobody to sign in", code !== 0 && said.includes("go to Settings, My account, and copy the address") && !said.includes("navigate to"), said.replace(/\[mcp-inspector\].*/g, "").slice(-650));
});

const hosted = (state: string, more = {}) => `/connect?${new URLSearchParams({ response_type: "code", client_id: "https://claude.ai/oauth/mcp-oauth-client-metadata", redirect_uri: "https://claude.ai/api/mcp/auth_callback", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256", state, resource: MCP, ...more })}`;
await step("the way to claude.ai", async () => {
  await me.page.goto(SITE + hosted("short"));
  await me.page.getByRole("button", { name: t("同意并连接"), exact: true }).waitFor();
  await shot(me.page, "consent-claude");
  me.left.length = 0;
  await press(me.page, "同意并连接").catch(() => {});
  await until(() => me.left.some((u) => u.startsWith("https://claude.ai/")));
  const to = new URL(me.left.find((u) => u.startsWith("https://claude.ai/")) ?? "about:blank");
  check("Allow leaves for claude.ai with a code, the state and who we are", to.pathname === "/api/mcp/auth_callback" && to.searchParams.get("code")?.startsWith("ac_") && to.searchParams.get("state") === "short" && to.searchParams.get("iss") === SITE, [...to.searchParams.keys()]);
  check("the browser stopped nothing", !me.blocked.length && outside.some((h) => h.startsWith("claude.ai")), [me.blocked, outside]);
});

await step("someone new, with a long state in Chinese", async () => {
  const they = await person(true), state = "很长的状态 long &=?#%/+ ".repeat(40);
  await they.page.goto(SITE + hosted(state));
  await they.page.getByRole("link", { name: t("注册新账号") }).click();
  await they.page.locator("input[name=confirm]").waitFor();
  await they.page.locator("input[name=email]").fill(NEW);
  await they.page.locator("input[name=password]").fill(PASSWORD);
  await they.page.locator("input[name=confirm]").fill(PASSWORD);
  await press(they.page, "注册并登录");
  await press(they.page, "跳过，个人使用");
  await they.page.getByRole("button", { name: t("同意并连接"), exact: true }).waitFor();
  await shot(they.page, "consent-phone");
  check("nothing sticks out on a phone", await they.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await press(they.page, "同意并连接").catch(() => {});
  await until(() => they.left.length);
  check("the state came through registering and making a space whole", new URL(they.left[0] ?? "about:blank").searchParams.get("state") === state, they.left[0]?.slice(0, 200));
});

await step("what else the page can say", async () => {
  const en = await person(false, "en");
  await en.page.goto(SITE + hosted("s"));
  await en.page.locator("input[name=email]").fill(LIN);
  await en.page.locator("input[name=password]").fill("new-password-1");
  await en.page.getByRole("button", { name: "Sign in", exact: true }).click();
  await en.page.getByRole("button", { name: "Allow", exact: true }).waitFor();
  await shot(en.page, "consent-en");
  await en.page.goto(`${SITE}/settings/account`);
  await shot(en.page, "settings-en", en.page.locator("section", { hasText: "Connect AI apps" }).last());
  await me.page.goto(SITE + hosted("s", { client_id: "https://other.example.com/app" }));
  check("another app is named as one that cannot", (await me.page.evaluate(() => document.body.innerText)).includes("这个应用还不能用登录的方式连接"));
  await shot(me.page, "unknown-app");
  me.left.length = 0;
  await me.page.goto(SITE + hosted("s"));
  await me.page.getByRole("link", { name: t("取消"), exact: true }).click().catch(() => {});
  await until(() => me.left.length);
  check("Cancel tells the app no", new URL(me.left[0] ?? "about:blank").searchParams.get("error") === "access_denied", me.left);
});

await step("inside another site", async () => {
  const tab = { page: await me.context.newPage() };
  const other = createServer((_q, r) => r.writeHead(200, { "content-type": "text/html" }).end(`<iframe src="${SITE}${hosted("s").replaceAll("&", "&amp;")}" width="800" height="700"></iframe>`));
  await new Promise<void>((done) => other.listen(6500 + n, "127.0.0.1", done));
  const { headers } = await tab.page.goto(SITE + hosted("s")).then(async (r: any) => ({ headers: await r.allHeaders() }));
  check("the page says that no other site may frame it, and is kept nowhere", headers["content-security-policy"] === "frame-ancestors 'none'" && headers["x-frame-options"] === "DENY" && /no-store/.test(headers["cache-control"]) && headers["referrer-policy"] === "strict-origin", headers);
  check("and shows there when opened by itself", (await tab.page.evaluate(() => document.body.innerText)).includes("把 Claude 连接到 Allpage"));
  await tab.page.goto(`http://localhost:${6500 + n}/`);
  await new Promise((r) => setTimeout(r, 1500));
  const inside = await Promise.all(tab.page.frames().slice(1).map((f: any) => Promise.race([f.evaluate(() => document.body?.innerText ?? "").catch(() => ""), new Promise((r) => setTimeout(() => r(""), 4_000))])));
  check("the page does not show in a frame", !inside.join("").includes("Allpage"), inside);
  other.close();
});

console.log(`checks (${engine}): ran ${ran}, passed ${passed}`);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5_000))]);
process.exit(ran === passed ? 0 : 1);
