// Temporary: the three menus when the focus leaves them, with real keys and a real mouse.   SIDE=before | after   leave.mts chromium | webkit | firefox
import { createRequire } from "node:module";
import { firefox, KEY } from "./firefox.mts";
/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", who = process.argv[2], side = process.env.SIDE!;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Key = keyof typeof KEY;
type Browser = { open(url: string): Promise<any>; run(js: string): Promise<any>; press(key: Key, shift?: boolean): Promise<any>; click(x: number, y: number): Promise<any>; inFrame(find: string, js: string): Promise<any>; cookies(all: Record<string, string>): Promise<void>; end(): Promise<any> };
async function start(): Promise<Browser> {
  if (who === "firefox") {
    const f = await firefox(true, 4444);
    console.log("note firefox", f.version);
    await f.size(1440, 985);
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
  };
}
const b = await start();
let ran = 0, passed = 0, broke = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${side} ${who}: ${what}`, ok ? "" : JSON.stringify(more)); };
const session = await encode({ token: { sub: "two" }, secret: process.env.AUTH_SECRET!, salt: COOKIE }) as string;
const until = async (js: string, ms = 6_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await b.run(js).catch(() => false)) return true; return false; };

const MORE = `[...document.querySelectorAll("header button[aria-haspopup=menu], button[aria-haspopup=menu]")].find((n) => n.getAttribute("aria-label") === "更多")`;
const SPACES = `document.querySelectorAll("aside button[aria-expanded]")[0]`, ACCOUNT = `[...document.querySelectorAll("aside button[aria-expanded]")].at(-1)`;
const FRAME = `[...document.querySelectorAll(".preview-box iframe")].find((n) => n.getBoundingClientRect().width > 50)`;
const byText = (text: string) => `[...document.querySelectorAll("aside a, aside button, [role^=menuitem]")].find((n) => n.innerText.includes("${text}"))`;
const open = (menu: string) => b.run(`return ${menu}.getAttribute("aria-expanded") === "true"`);
const marked = () => b.run(`return document.documentElement.hasAttribute("data-menu-open")`);
const focused = (el: string) => b.run(`return document.activeElement === ${el}`);
const active = () => b.run(`const a = document.activeElement; return a.tagName + " " + (a.getAttribute("aria-label") || a.innerText || a.title || "").slice(0, 30)`);
async function byKey(menu: string) { await b.run(`${menu}.focus()`); await b.press("Enter"); await wait(250); if (!(await open(menu))) throw new Error("Enter did not open the menu"); }
async function mouse(el: string) { const [x, y] = await b.run(`const e = ${el}; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return [r.x + Math.min(r.width / 2, 60), r.y + r.height / 2]`); await b.click(x, y); await wait(250); }
/** Presses Tab until the focus is on `el`, and says where it went. */
async function tabTo(el: string, back = false, most = 45) { const way: string[] = []; for (let i = 0; i < most; i++) { await b.press("Tab", back); await wait(60); way.push(await active()); if (await focused(el)) return way; } throw new Error(`Tab does not get there: ${way.join(" > ")}`); }
async function step(name: string, path: string, ready: string, run: () => Promise<void>) {
  try { await b.cookies({ lang: "zh", tz: "Asia/Shanghai", [COOKIE]: session }); await b.open(SITE + path); if (!(await until(`return !!(${ready})`, 15_000))) throw new Error("the page is not there"); await wait(900); await run(); }
  catch (e) { broke++; console.log(`FAIL ${side} ${who}: ${name} broke off`, String(e).slice(0, 900)); }
}

for (const [what, path] of [["slides", "/slides/s1"], ["free page", "/pages/p1"]]) {
  const at = `More, ${what}`, ready = `${MORE} && ${FRAME}`;
  const gone = async (how: string) => {
    check(`${at}: ${how}, the menu is closed`, !(await open(MORE)));
    check(`${at}: ${how}, the clear sheet is gone`, !(await marked()) && await b.run(`return getComputedStyle(${FRAME}.closest(".preview-box"), "::after").content === "none"`));
    check(`${at}: ${how}, the focus stays in the preview`, await focused(FRAME), await active());
    await pressed(how);
  };
  // a <details> shows a press by itself
  const pressed = async (how: string) => {
    const page = what === "free page", read = () => b.inFrame(`return ${FRAME}`, page ? `return String(document.querySelector("details").open)` : `return document.documentElement.dataset.presses`);
    if (!page) await b.inFrame(`return ${FRAME}`, `document.documentElement.dataset.presses = "0"; document.addEventListener("pointerdown", () => { document.documentElement.dataset.presses = String(+document.documentElement.dataset.presses + 1); }, true)`);
    const was = await read();
    const [x, y] = await b.run(`const r = ${FRAME}.getBoundingClientRect(); return [r.x + r.width * 0.4, r.y + Math.min(r.height, innerHeight - r.y) * 0.5]`);
    await b.click(x, y); await wait(250);
    const now = await read();
    check(`${at}: ${how}, the first press on the preview reaches it`, was === (page ? "false" : "0") && now === (page ? "true" : "1"), [was, now]);
  };
  await step(`${at}, control`, path, ready, () => pressed("no menu was opened"));
  await step(`${at}, Tab`, path, ready, async () => {
    await byKey(MORE);
    console.log(`note ${side} ${who}: ${at}: ${(await tabTo(FRAME)).join(" > ")}`);
    await wait(200);
    await gone("Tab into the preview");
  });
  await step(`${at}, straight`, path, ready, async () => {
    await byKey(MORE);
    await b.press("Tab"); await wait(150);
    check(`${at}: Tab to the first item leaves the menu open`, await open(MORE) && await b.run(`return document.activeElement.getAttribute("role")?.startsWith("menuitem")`), await active());
    await b.run(`${FRAME}.focus()`); await wait(250);
    await gone("from an item straight into the preview");
  });
  await step(`${at}, Esc`, path, ready, async () => {
    await byKey(MORE);
    const items = await b.run(`return document.querySelectorAll("[role=menu] [role^=menuitem]:not([disabled])").length`);
    let stayed = true;
    for (let i = 1; i < items; i++) { await b.press("Tab"); await wait(100); stayed &&= await open(MORE); }
    for (let i = 1; i < items; i++) { await b.press("Tab", true); await wait(100); stayed &&= await open(MORE); }
    check(`${at}: going to and fro among its ${items} items leaves it open`, stayed);
    await b.press("Escape"); await wait(200);
    check(`${at}: Esc closes it and goes back to the button`, !(await open(MORE)) && await focused(MORE), await active());
    if (what === "slides") {
      const box = `document.querySelector("[role=menuitemcheckbox]")`, on = () => b.run(`return ${box}?.getAttribute("aria-checked")`);
      await mouse(MORE); const was = await on(); await mouse(box);
      check(`${at}: ticking with the mouse works and leaves it open`, await open(MORE) && await on() !== was, [was, await on()]);
      const now = await on(); await b.run(`${box}.focus()`); await b.press("Enter"); await wait(200);
      check(`${at}: ticking with the keyboard works and leaves it open`, await open(MORE) && await on() !== now, [now, await on()]);
    }
  });
}
const HOME = "document.querySelector('h1') && " + SPACES, expanded = () => b.run(`return document.querySelectorAll("aside button[aria-expanded=true]").length`);
for (const by of ["mouse", "keyboard"] as const) {
  const choose = async (menu: string, el: string, back: boolean) => {
    if (by === "mouse") { await mouse(menu); if (!(await open(menu))) throw new Error("a press did not open the menu"); return mouse(el); }
    await byKey(menu); await tabTo(el, back, 8); if (!(await open(menu))) throw new Error("the menu closed on the way to its item"); await b.press("Enter"); await wait(250);
  };
  await step(`another space, ${by}`, "/home", HOME, async () => {
    const other = (await b.run(`return ${SPACES}.innerText`)).includes("示例公司") ? "第二家公司" : "示例公司";
    await choose(SPACES, `[...document.querySelectorAll("aside form button")].find((n) => n.innerText.includes("${other}"))`, false);
    check(`another space, ${by}: it is chosen and the menu closes`, await until(`return ${SPACES}.innerText.includes("${other}") && ${SPACES}.getAttribute("aria-expanded") === "false"`), await b.run(`return ${SPACES}.innerText`));
  });
  await step(`my account, ${by}`, "/home", HOME, async () => {
    await choose(ACCOUNT, byText("个人账号"), true);
    check(`my account, ${by}: its page opens and the menu closes`, await until(`return location.pathname === "/settings/account" && !document.querySelector("aside button[aria-expanded=true]")`), await b.run("return location.href"));
  });
  await step(`sign out, ${by}`, "/home", HOME, async () => {
    await choose(ACCOUNT, byText("退出"), true);
    check(`sign out, ${by}: signed out`, await until(`return location.pathname === "/login"`, 10_000), await b.run("return location.href"));
  });
}
await step("plain words", "/home", HOME, async () => {
  await mouse(SPACES);
  await mouse(`[...document.querySelectorAll("aside div")].find((n) => n.innerText === "切换空间")`);
  check("a press on plain words in the menu leaves it open", await open(SPACES), await active());
});
await step("two menus", "/home", HOME, async () => {
  await byKey(SPACES); await tabTo(ACCOUNT); await b.press("Enter"); await wait(250);
  check("the menu of the spaces is closed when that of the account opens by key", !(await open(SPACES)) && await open(ACCOUNT) && await expanded() === 1, await expanded());
  await tabTo(SPACES, true); await b.press("Enter"); await wait(250);
  check("and the other way round", await open(SPACES) && !(await open(ACCOUNT)) && await expanded() === 1, await expanded());
});
await step("a link of the sidebar", "/home", HOME, async () => {
  await byKey(ACCOUNT); await tabTo(byText("知识库"), true); await b.press("Enter");
  check("a link chosen by key opens its page", await until(`return location.pathname.startsWith("/knowledge")`), await b.run("return location.href"));
  await wait(500);
  check("and no menu is open there", await expanded() === 0 && !(await marked()), await expanded());
});
await b.end();
console.log(`checks (${side} ${who}): ran ${ran}, passed ${passed}, broke off ${broke}`);
process.exit(side === "before" || (ran === passed && !broke) ? 0 : 1);
