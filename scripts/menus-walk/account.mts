// Temporary: the account menu by key, in the sidebar and in the drawer.   SIDE=before | after   account.mts chromium | webkit | firefox
import { createRequire } from "node:module";
import { firefox, KEY } from "./firefox.mts";
/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", who = process.argv[2], side = process.env.SIDE!;
import { appendFileSync } from "node:fs";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Key = keyof typeof KEY;
type Browser = { open(url: string): Promise<any>; run(js: string): Promise<any>; press(key: Key, shift?: boolean): Promise<any>; click(x: number, y: number): Promise<any>; inFrame(find: string, js: string): Promise<any>; cookies(all: Record<string, string>): Promise<void>; size(w: number, h: number): Promise<any>; shot(): Promise<string>; end(): Promise<any> };
async function start(): Promise<Browser> {
  if (who === "firefox") {
    const f = await firefox(true, 4444);
    console.log("note firefox", f.version);
    return { ...f, press: (key, shift) => f.press(KEY[key], shift ? KEY.Shift : undefined), cookies: async (all) => { await f.open(`${SITE}/robots.txt`); await f.clear(); for (const [n, v] of Object.entries(all)) await f.cookie(n, v); } };
  }
  const browser = await web("playwright-core")[who].launch(), context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage();
  // Safari goes to links and buttons with Alt+Tab, unless set otherwise
  const name = (key: Key, shift?: boolean) => `${shift ? "Shift+" : ""}${key === "Tab" && who === "webkit" ? "Alt+" : ""}${key}`;
  return {
    open: (url) => page.goto(url), run: (js) => page.evaluate(`(() => { ${js} })()`), press: (key, shift) => page.keyboard.press(name(key, shift)), click: (x, y) => page.mouse.click(x, y, { delay: 80 }),
    // the free page stands in a frame of the frame
    inFrame: async (find, js) => { const f = await (await page.evaluateHandle(`(() => { ${find} })()`)).asElement().contentFrame(); return (f.childFrames()[0] ?? f).evaluate(`(() => { ${js} })()`); },
    cookies: async (all) => { await context.clearCookies(); await context.addCookies(Object.entries(all).map(([n, value]) => ({ name: n, value, url: SITE }))); }, end: () => browser.close(),
    size: (width, height) => page.setViewportSize({ width, height }), shot: async () => (await page.screenshot({ type: "png" })).toString("base64"),
  };
}
const b = await start();
let ran = 0, passed = 0, broke = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${side} ${who}: ${what}`, ok ? "" : JSON.stringify(more)); };
const session = await encode({ token: { sub: "two" }, secret: process.env.AUTH_SECRET!, salt: COOKIE }) as string;
const until = async (js: string, ms = 6_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await b.run(js).catch(() => false)) return true; return false; };


const NOW = `[...document.querySelectorAll("aside")].find((n) => n.getBoundingClientRect().width > 50)`, BUTTON = `[...${NOW}.querySelectorAll("button[aria-expanded]")].at(-1)`;
const item = (text: string) => `[...${NOW}.querySelectorAll("a, button")].find((n) => n.innerText.trim() === "${text}")`;
const open = () => b.run(`return ${BUTTON}.getAttribute("aria-expanded") === "true"`), on = (el: string) => b.run(`return document.activeElement === ${el}`);
const active = () => b.run(`const a = document.activeElement; return a.tagName + " " + (a.getAttribute("aria-label") || a.innerText || "").slice(0, 30)`);
const press = async (key: Key, shift = false) => { await b.press(key, shift); await wait(200); };
for (const [where, w, h] of [["sidebar", 1440, 900], ["drawer", 390, 844]] as const) try {
  await b.size(w, h);
  await b.cookies({ lang: "zh", tz: "Asia/Shanghai", [COOKIE]: session });
  const ready = async () => {
    await b.open(`${SITE}/home`); if (!(await until("return !!document.querySelector('h1')", 15_000))) throw new Error("the page is not there"); await wait(900);
    if (where === "drawer") { await b.run(`document.querySelector('[aria-label="打开菜单"]').click()`); await wait(400); }
  };
  await ready();
  await b.run(`${BUTTON}.focus()`); await press("Enter");
  check(`${where}: Enter opens the menu`, await open());
  const place = await b.run(`const r = (e) => { const x = e.getBoundingClientRect(); return [x.x, x.y, x.width, x.height].map((n) => Math.round(n * 10) / 10); }; return JSON.stringify({ window: [innerWidth, innerHeight], menu: r(${item("个人账号")}.parentElement), account: r(${item("个人账号")}), out: r(${item("退出")}), button: r(${BUTTON}) })`);
  console.log(`PLACE ${who} ${where} ${place}`);
  appendFileSync(`/tmp/shots-${side}.txt`, (await b.shot()).match(/.{1,4000}/g)!.map((d, i) => `SHOT ${who}-${where} ${i} ${d}\n`).join(""));
  await press("Tab");
  check(`${where}: Tab goes to 个人账号, the menu stays`, await on(item("个人账号")) && await open(), await active());
  await press("Tab");
  check(`${where}: Tab goes on to 退出, the menu stays`, !!(await b.run(`return !!${item("退出")}`)) && await on(item("退出")) && await open(), await active());
  await press("Tab", true);
  check(`${where}: Shift+Tab comes back to 个人账号`, await on(item("个人账号")) && await open(), await active());
  await press("Tab", true);
  check(`${where}: and to the button, the menu stays`, await on(BUTTON) && await open(), await active());
  await press("Tab"); await press("Tab"); await press("Tab");
  check(`${where}: Tab past 退出 closes it, and the focus goes on`, !(await open()) && !(await on(BUTTON)), [await open(), await active()]);
  console.log(`note ${side} ${who}: ${where}: after 退出 comes`, await active());
  await ready();
  await b.run(`${BUTTON}.focus()`); await press("Enter"); await press("Tab"); await press("Enter");
  check(`${where}: Tab, Enter opens the account's page`, await until(`return location.pathname === "/settings/account"`), await b.run("return location.href"));
  await ready();
  await b.run(`${BUTTON}.focus()`); await press("Enter"); await press("Tab"); await press("Tab"); await press("Enter");
  check(`${where}: Tab, Tab, Enter signs out`, await until(`return location.pathname === "/login"`, 10_000), await b.run("return location.href"));
} catch (e) { broke++; console.log(`FAIL ${side} ${who}: ${where} broke off`, String(e).slice(0, 900)); }
await b.end();
console.log(`checks (${side} ${who}): ran ${ran}, passed ${passed}, broke off ${broke}`);
process.exit(side === "before" || (ran === passed && !broke) ? 0 : 1);
