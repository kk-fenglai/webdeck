// Temporary: the real Claude Code, with the two commands as the page's buttons copy them, typed into an interactive shell. The
// browser that `claude mcp login` opens is the one the person is already signed in with.
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { db } from "../../apps/web/lib/db/index";
import { members, orgs, users } from "../../apps/web/lib/db/schema";
import { hashUserPassword } from "../../apps/web/lib/password";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url)), SITE = "http://localhost:3000";
await db.insert(users).values({ id: "cc", email: "cc@example.com", passwordHash: await hashUserPassword("right-1234"), emailVerified: new Date() });
await db.insert(orgs).values({ id: "cc", slug: "cc", name: "Kaiyue" });
await db.insert(members).values({ orgId: "cc", userId: "cc", role: "rep" });

const home = mkdtempSync(`${tmpdir()}/home-`), one = mkdtempSync(`${tmpdir()}/one-`), two = mkdtempSync(`${tmpdir()}/two-`), bin = mkdtempSync(`${tmpdir()}/bin-`), opened = `${bin}/opened`;
for (const name of ["open-it", "xdg-open"]) { writeFileSync(`${bin}/${name}`, `#!/bin/sh\nprintf %s "$1" > ${opened}\n`); chmodSync(`${bin}/${name}`, 0o755); }
const shell = spawn("script", ["-qec", "bash --norc -i", "/dev/null"], { cwd: one, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, BROWSER: `${bin}/open-it`, DISPLAY: ":0", TERM: "xterm", PS1: "$ " } });
let out = "";
shell.stdout.on("data", (d) => { out += d; });
const plain = () => out.replace(/\x1b\][^\x07]*\x07|\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/(code|state|code_challenge)=[^&\s]+/g, "$1=…");
const until = async (what: string, ok: () => unknown, ms = 40_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) { console.log("ok   " + what); return; } await new Promise((r) => setTimeout(r, 100)); } console.log(`FAIL ${what}\n${plain().slice(-2500)}`); process.exit(1); };

const browser = await web("playwright-core").chromium.launch(), context = await browser.newContext({ locale: "zh-CN" });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: SITE });
await context.addCookies([{ name: "lang", value: "zh", url: SITE }]);
const page = await context.newPage();
await page.goto(`${SITE}/settings/account`);
await page.locator("input[name=email]").fill("cc@example.com");
await page.locator("input[name=password]").fill("right-1234");
await page.keyboard.press("Enter");
await page.waitForURL((url: URL) => url.pathname !== "/login");
await page.goto(`${SITE}/settings/account`);
const copy = async (name: string) => { await page.getByRole("button", { name, exact: true }).click(); await page.getByRole("button", { name: "已复制", exact: true }).waitFor(); return page.evaluate(() => navigator.clipboard.readText()) as Promise<string>; };

const first = await copy("复制第 1 条");
console.log("copied:", first);
shell.stdin.write(`${first}\r`);
await until("Claude Code added it, for every folder", () => /Added HTTP MCP server allpage .* to user config/.test(plain()));
await new Promise((r) => setTimeout(r, 1500));
const second = await copy("复制第 2 条");
console.log("copied:", second);
shell.stdin.write(`${second}\r`);
await until("it opened a browser by itself", () => existsSync(opened) && readFileSync(opened, "utf8").startsWith(`${SITE}/connect?`));
const tab = await context.newPage();
await tab.goto(readFileSync(opened, "utf8"));
await tab.getByRole("button", { name: "同意并连接", exact: true }).click();
await until("signed in", () => /Authenticat(ed|ion successful)|Successfully|Logged in/i.test(plain()));
await new Promise((r) => setTimeout(r, 1500));
shell.stdin.write(`cd ${two}\rclaude mcp list\r`);
await until("connected, from another folder", () => /allpage: .*Connected/.test(plain()));
await page.reload();
await until("the settings list it", async () => /Claude Code\s*·\s*Kaiyue/.test(await page.locator("section", { hasText: "连接 AI 应用" }).last().innerText()));
console.log("--- the terminal\n" + plain());
await browser.close();
shell.kill();
process.exit(0);
