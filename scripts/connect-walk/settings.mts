// Temporary: "Connect AI apps" in the settings (feat/login-connect), in a real browser. Made-up people.
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { connect, exchange, liveConnections } from "../../apps/web/lib/connect/connections";
import { db } from "../../apps/web/lib/db/index";
import { connections, members, orgs, users } from "../../apps/web/lib/db/schema";
import { makeFmt, translate } from "../../apps/web/lib/i18n/core";
import { hashUserPassword } from "../../apps/web/lib/password";
import { membershipIn } from "../../apps/web/lib/spaces";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const engine = process.argv[2], SITE = "http://localhost:3000", MCP = `${SITE}/api/mcp`, ZONE = "Asia/Shanghai", id = `lin-${engine}`, PASSWORD = "right-1234";
const CC = { id: "https://claude.ai/oauth/claude-code-client-metadata", app: "Claude Code", redirectUri: "http://localhost:51234/callback", local: true }, verifier = "v".repeat(43);
let ran = 0, passed = 0;
const check = (what: string, ok: unknown, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${engine}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 700)); };

await db.insert(users).values({ id, email: `${id}@example.com`, name: "Lin", passwordHash: await hashUserPassword(PASSWORD), emailVerified: new Date() });
await db.insert(orgs).values({ id: `a-${engine}`, slug: `a-${engine}`, name: "凯越橱柜" });
await db.insert(members).values({ orgId: `a-${engine}`, userId: id, role: "admin" });
const m = (await membershipIn({ id, email: `${id}@example.com`, name: "Lin" }, `a-${engine}`))!;
/** A computer that connected so many minutes ago: which row it is, and its use of Allpage. */
async function computer(minutesAgo: number) {
  const code = await connect(m, 0, CC, { code_challenge: createHash("sha256").update(verifier).digest("base64url") });
  const fields: Record<string, string> = { grant_type: "authorization_code", code, client_id: CC.id, redirect_uri: CC.redirectUri, code_verifier: verifier };
  const got = await exchange((name) => fields[name], new Headers()) as { access_token: string }, [{ id: which }] = await liveConnections(id);
  const at = new Date(Date.now() - minutesAgo * 60_000);
  await db.update(connections).set({ createdAt: at }).where(eq(connections.id, which));
  const use = async () => { await new Promise((r) => setTimeout(r, 5)); return (await fetch(MCP, { method: "POST", headers: { authorization: `Bearer ${got.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).status; };
  return { id: which, at, use };
}

const browser = await web("playwright-core")[engine].launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "zh-CN", timezoneId: ZONE });
await context.addInitScript(() => { const c = navigator.clipboard, real = c?.writeText.bind(c); if (real) c.writeText = async (text: string) => { (window as any).copied = text; return real(text); }; });
const page = await context.newPage();
page.setDefaultTimeout(20_000);
const speak = (lang: string) => context.addCookies([{ name: "lang", value: lang, url: SITE }]);
const section = (lang: "zh" | "en") => page.locator("section", { hasText: translate(lang, "连接 AI 应用") }).last();
const rows = async (lang: "zh" | "en") => (await section(lang).locator("xpath=.//div[button]/..").allInnerTexts() as string[]).filter((r) => /Claude Code\s*·/.test(r)).map((r) => r.replace(/\s+/g, " "));
const shot = async (lang: "zh" | "en", name: string) => {
  const data: Buffer = await section(lang).screenshot({ type: "jpeg", quality: 70 });
  appendFileSync(`/tmp/shots-${engine}.txt`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${engine}-${name} ${i} ${d}\n`).join(""));
};
const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

await speak("zh");
await page.goto(`${SITE}/settings/account`);
await page.locator("input[name=email]").fill(`${id}@example.com`);
await page.locator("input[name=password]").fill(PASSWORD);
await page.getByRole("button", { name: "登录", exact: true }).click();
await page.waitForURL((url: URL) => url.pathname !== "/login");
await page.goto(`${SITE}/settings/account`);
await section("zh").waitFor();
check("nobody connected: no mark, nothing to disconnect", !/最近用的|断开/.test(await section("zh").innerText()));

const desk = await computer(97);
check("the desk computer uses Allpage", (await desk.use()) === 200);
await page.reload();
check("one connection has no mark", (await rows("zh")).length === 1 && !/最近用的/.test((await rows("zh"))[0]), await rows("zh"));
const laptop = await computer(23);
const fmt = (lang: "zh" | "en", at: Date) => makeFmt(lang, ZONE).fmtDate(at);
for (const lang of ["zh", "en"] as const) {
  await speak(lang);
  for (const [who, use] of [["laptop", laptop], ["desk", desk]] as const) {
    await use.use();
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`${SITE}/settings/account`);
    const [first, second] = await rows(lang), mark = translate(lang, "最近用的是这个");
    check(`${lang}: two rows, newest first, each with when it connected to the minute, here`, first?.includes(fmt(lang, laptop.at)) && second?.includes(fmt(lang, desk.at)), [first, second, fmt(lang, laptop.at), fmt(lang, desk.at)]);
    check(`${lang}: the ${who} was used last, and is the one marked`, first?.includes(mark) === (who === "laptop") && second?.includes(mark) === (who === "desk"), [first, second]);
  }
  const at = section(lang);
  for (const [name, text] of [["复制第 1 条", `claude mcp add --transport http --scope user allpage ${MCP}`], ["复制第 2 条", "claude mcp login allpage"], ["复制地址", MCP]]) {
    await at.getByRole("button", { name: translate(lang, name), exact: true }).click();
    await at.getByRole("button", { name: translate(lang, "已复制"), exact: true }).waitFor();
    const copied = await page.evaluate(() => (window as any).copied);
    check(`${lang}: "${translate(lang, name)}" copies its text`, copied === text, copied);
    await at.getByRole("button", { name: translate(lang, name), exact: true }).waitFor();
  }
  await shot(lang, `settings-${lang}`);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    check(`${lang}: nothing is wider than a phone of ${width}`, (await wide()) <= 0, await wide());
  }
  await shot(lang, `settings-${lang}-phone`);
}
let asked = "";
const answer = (yes: boolean) => page.once("dialog", (d: any) => { asked = d.message(); void (yes ? d.accept() : d.dismiss()); });
answer(false);
await section("en").getByRole("button", { name: "Disconnect", exact: true }).first().click();
check("en: the question names when it connected", asked.includes("Claude Code") && asked.includes(fmt("en", laptop.at)), asked);
check("no: both stay", (await rows("en")).length === 2);
await speak("zh");
await page.reload();
answer(true);
await section("zh").getByRole("button", { name: "断开", exact: true }).last().click();
check("zh: the question names when it connected", asked.includes("Claude Code") && asked.includes(fmt("zh", desk.at)), asked);
console.log(`     ${engine}: ${asked}`);
for (let i = 0; i < 50 && (await rows("zh")).length > 1; i++) await new Promise((r) => setTimeout(r, 100));
const left = await rows("zh");
check("the one named is gone, the other stays, without a mark", left.length === 1 && left[0].includes(fmt("zh", laptop.at)) && !/最近用的/.test(left[0]), left);
check("and so it is for the two computers", (await desk.use()) === 401 && (await laptop.use()) === 200);
console.log(`${engine}: ${passed} of ${ran}`);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
process.exit(passed === ran ? 0 : 1);
