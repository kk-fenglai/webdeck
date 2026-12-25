import { encode } from "next-auth/jwt";
import { chromium, firefox, webkit, type Page } from "playwright-core";
import { db } from "../../apps/web/lib/db";
import { members, orgs, users } from "../../apps/web/lib/db/schema";

const side = process.env.SIDE!, after = side === "after", SITE = "http://localhost:3000", ADDRESS = `${SITE}/api/mcp`, COOKIE = "authjs.session-token";
let ran = 0, passed = 0;
const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(ok ? "ok" : "FAIL", `${side} ${name}`, JSON.stringify(more).replace(/wd_[\w-]{10,}/g, "wd_…")); };
await db.insert(users).values({ id: "mei", email: "mei@example.com", name: "Lin Wei" }).onConflictDoNothing();
await db.insert(orgs).values({ id: "shop", name: "Kaiyue", slug: "shop" }).onConflictDoNothing();
await db.insert(members).values({ orgId: "shop", userId: "mei", role: "rep" }).onConflictDoNothing();

const WORDS = {
  zh: { address: "复制地址", token: "复制令牌", header: "复制请求头", command: "复制命令", copied: "已复制", revoke: "撤销", ask: "撤销后，用这个令牌接入的应用立刻不能再访问。确定撤销？" },
  en: { address: "Copy address", token: "Copy token", header: "Copy header", command: "Copy command", copied: "Copied", revoke: "Revoke", ask: "Once revoked, any app connected with this token loses access at once. Revoke it?" },
};
/** Nothing in the section reaches over the edge of the window, and nothing in it has to be scrolled sideways. The page scrolls in a box of its own. */
const fits = (page: Page) => page.evaluate(() => [...document.querySelector("#token-name")!.closest("section")!.querySelectorAll("*")].every((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth + 1 && (e.tagName === "INPUT" || e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === "inline"); }));
const lists = async (header: string) => { const [, name, value] = header.match(/^([^:]+): (.+)$/)!; return (await fetch(ADDRESS, { method: "POST", headers: { "content-type": "application/json", [name]: value }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })).status; };

const browsers = after ? { chromium, firefox, webkit } : { chromium };
for (const [engine, type] of Object.entries(browsers)) {
  const browser = await type.launch();
  for (const lang of ["zh", "en"] as const) for (const view of ["desktop", "phone"] as const) {
    const w = WORDS[lang], name = `${engine} ${view}-${lang}`;
    const context = await browser.newContext({ viewport: view === "phone" ? { width: 390, height: 844 } : { width: 1366, height: 900 }, deviceScaleFactor: view === "phone" ? 2 : 1, reducedMotion: "reduce" });
    await context.addCookies([["lang", lang], ["tz", "UTC"], [COOKIE, await encode({ token: { sub: "mei", sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE })]].map(([n, value]) => ({ name: n, value, url: SITE })));
    await context.addInitScript({ content: "window.taken = []; { const c = navigator.clipboard, w = c.writeText.bind(c); c.writeText = async (t) => { await w(t); window.taken.push(t); }; } document.addEventListener('copy', () => { const f = document.activeElement; window.taken.push(f.value.slice(f.selectionStart, f.selectionEnd)); });" });
    if (engine === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const page = await context.newPage(), section = page.locator("section", { has: page.locator("#token-name") });
    const shot = async (when: string) => {
      if (engine !== "chromium") return;
      await page.evaluate(() => document.fonts.ready.then(() => {})); await page.mouse.move(0, 0);
      await section.evaluate((s) => { s.style.scrollMarginTop = "72px"; s.scrollIntoView({ block: "start" }); }); await page.waitForTimeout(1700);
      (await page.screenshot({ type: "jpeg", quality: 80 })).toString("base64").match(/.{1,4000}/g)!.forEach((d, i) => console.log(`SHOT ${when}-${view}-${lang}-${side} ${i} ${d}`));
    };
    /** Presses the button and says what went to the clipboard; the value shown beside it has to be the same. */
    const copies = async (label: string) => {
      // the row itself: its button is called something else for a moment after the press
      const row = (await section.getByRole("button", { name: label, exact: true }).locator("xpath=ancestor::div[.//code][1]").elementHandle())!;
      const shown = await (await row.$("code"))!.innerText(), button = (await row.$("button"))!;
      await button.click();
      await page.waitForFunction(([b, copied]) => (b as HTMLElement).textContent === copied, [button, w.copied] as const, { timeout: 5000 });
      const took = await page.evaluate(() => (window as unknown as { taken: string[] }).taken.at(-1));
      return { shown, same: took === shown && (await row.isVisible()) };
    };
    await page.goto(`${SITE}/settings/account`, { waitUntil: "networkidle" });
    await shot("no-token");
    const narrow = await fits(page);
    if (after) {
      const address = await copies(w.address);
      check(`${name}: the address is there before there is a token, and copies`, address.shown === ADDRESS && address.same, address);
    }
    await page.fill("#token-name", "my app"); await section.locator("form button[type=submit]").click();
    await section.getByRole("button", { name: w.command, exact: true }).waitFor();
    await shot("new-token");
    const token = await copies(w.token), command = await copies(w.command);
    check(`${name}: the token copies`, /^wd_[\w-]{43}$/.test(token.shown) && token.same, token);
    check(`${name}: the command for Claude Code is there and copies`, command.shown === `claude mcp add --transport http allpage ${ADDRESS} --header "Authorization: Bearer ${token.shown}"` && command.same, command);
    if (after) {
      const header = await copies(w.header);
      check(`${name}: the header copies`, header.shown === `Authorization: Bearer ${token.shown}` && header.same, header);
      check(`${name}: nothing sticks out`, narrow && await fits(page));
      check(`${name}: what was copied connects`, await lists(header.shown) === 200);
      if (engine === "chromium") {
        check(`${name}: and is in the clipboard`, await page.evaluate(() => navigator.clipboard.readText()) === header.shown);
      }
      check(`${name}: no app is named but Claude Code`, !/千问|Qwen/i.test(await section.innerText()));
      await page.reload({ waitUntil: "networkidle" });
      check(`${name}: the token is gone after a reload, the address is not`, !(await page.content()).includes(token.shown) && (await section.innerText()).includes(ADDRESS));
      let asked = ""; page.once("dialog", (d) => { asked = d.message(); void d.accept(); });
      await section.getByRole("button", { name: w.revoke, exact: true }).click();
      await section.getByRole("button", { name: w.revoke, exact: true }).waitFor({ state: "detached" });
      check(`${name}: revoking asks about apps`, asked === w.ask, asked);
      check(`${name}: and what was copied is refused`, await lists(header.shown) === 401);
    } else { page.once("dialog", (d) => void d.accept()); await page.reload({ waitUntil: "networkidle" }); await section.getByRole("button", { name: w.revoke, exact: true }).click(); await section.getByRole("button", { name: w.revoke, exact: true }).waitFor({ state: "detached" }); }
    await context.close();
  }
  await browser.close();
}
const expected = after ? 3 * 4 * 10 + 4 : 8;
console.log(`walk ${side}: expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
