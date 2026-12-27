// Temporary: menus that close, the home page signed in and out, and a long department, in a real browser against a production build.
//   SIDE=before | after   walk.mts chromium | firefox | webkit | time
import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", engine = process.argv[2], side = process.env.SIDE!;
const sessionOf = (sub: string) => encode({ token: { sub }, secret: process.env.AUTH_SECRET!, salt: COOKIE }) as Promise<string>;
let ran = 0, passed = 0, broke = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${side} ${engine}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 600)); return ok; };
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

if (engine === "time") {
  const signedIn = `${COOKIE}=${await sessionOf("two")}`;
  for (let i = 0; i < 10; i++) for (const cookie of ["", signedIn]) await (await fetch(SITE, { headers: { cookie } })).text();
  const took: Record<string, number[]> = { out: [], in: [] };
  for (let i = 0; i < 60; i++) for (const who of ["out", "in"]) { const at = performance.now(); await (await fetch(SITE, { headers: { cookie: who === "in" ? signedIn : "" } })).text(); took[who].push(performance.now() - at); }
  for (const who of ["out", "in"]) { const all = took[who].sort((a, b) => a - b); console.log(`TIME ${side} home page, signed ${who}: median ${all[30].toFixed(1)} ms, 90% ${all[54].toFixed(1)} ms of 60`); }
  for (const [path, lang] of [["/", "zh"], ["/", "en"], ["/zh", ""], ["/robots.txt", ""], ["/sitemap.xml", ""], ["/llms.txt", ""]]) {
    const r = await fetch(SITE + path, { headers: lang ? { cookie: `lang=${lang}` } : {} }), text = (await r.text()).replace(/<script(?! type="application\/ld)[\s\S]*?<\/script>/g, "").replace(/<link[^>]*_next[^>]*>/g, "").replace(/<!--.*?-->/g, "").replace(/__variable_\w+|\w+_module__\w+/g, "");
    if (path === "/" && lang === "en") console.log("HEAD", text.slice(0, text.indexOf("<body")), "\nBODY", sha(text.slice(text.indexOf("<body"))), "END", text.slice(-700));
    console.log(`SAME ${path} ${lang} ${r.status} ${text.length} ${sha(text)} cache=${r.headers.get("cache-control")}`);
  }
  process.exit(0);
}

type Lang = "zh" | "en";
const W = {
  zh: { create: "新建工程", collapse: "收起侧边栏", drawer: "打开菜单", knowledge: "知识库", account: "个人账号", out: "退出", more: "更多", share: "分享", tools: "工具", versions: "版本", signIn: "登录", start: "免费开始", have: "已有账号？登录", signUp: "注册", enter: "进入工作台", kept: ["试一试", "去试试", "注册试用"], dept: "部门", period: "时间段", file: "中文" },
  en: { create: "New project", collapse: "Collapse sidebar", drawer: "Open menu", knowledge: "Knowledge base", account: "My account", out: "Sign out", more: "More", share: "Share", tools: "Tools", versions: "Versions", signIn: "Sign in", start: "Start free", have: "Have an account? Sign in", signUp: "Sign up", enter: "Open workspace", kept: ["Try it", "Try it", "Try it free"], dept: "Department", period: "Period", file: "英文" },
} as const;
const browser = await web("playwright-core")[engine].launch();

async function step(name: string, who: string | null, lang: Lang, width: number, run: (page: any, shot: (n: string) => Promise<void>) => Promise<void>) {
  const phone = width < 700;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, colorScheme: "light", locale: lang === "zh" ? "zh-CN" : "en-US", timezoneId: "Asia/Shanghai", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], ...(who ? [[COOKIE, await sessionOf(who)]] : [])].map(([n, value]) => ({ name: n, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  await page.addInitScript(() => { const seen = ((window as any).seen = [] as string[]); for (const type of ["pointerdown", "mousedown", "pointerup", "click", "touchstart", "pointercancel"]) window.addEventListener(type, (e) => seen.push(`${type} ${Math.round(performance.now())} ${(e.target as Element).tagName}.${(e.target as Element).textContent?.slice(0, 12)}`), true); });
  page.on("pageerror", (e: any) => String(e).includes("_rsc=") || console.log(`note ${side} ${engine}: page error`, String(e).slice(0, 300)));
  const shot = async (n: string) => {
    if (engine !== "chromium" && !n.startsWith("断在")) return;
    await page.waitForTimeout(400);
    const data: Buffer = await page.screenshot({ type: "jpeg", quality: 72 });
    appendFileSync(`/tmp/shots-${side}.txt`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${engine === "chromium" ? "" : engine + "-"}${side === "before" ? "改前" : "改后"}-${phone ? "手机" : "电脑"}${phone && width !== 390 ? width : ""}-${W[lang].file}-${n} ${i} ${d}\n`).join(""));
  };
  try { await run(page, shot); } catch (e) { broke++; console.log(`FAIL ${side} ${engine}: ${name}, ${width}, ${lang} broke off`, String((e as Error).stack ?? e).slice(0, 700), page.url(), (await page.evaluate(() => document.body.innerText).catch(String)).slice(0, 200)); await shot(`断在-${name}`).catch(() => {}); }
  await context.close();
}

/** One menu, tried in every way. `at` finds its button; `phone` taps instead of clicking. */
function menuOf(page: any, name: string, button: any, phone: boolean, shot: (n: string) => Promise<void>, at: string) {
  const press = (l: any, o = {}) => (phone ? l.tap(o) : l.click(o));
  const isOpen = async () => { await page.waitForTimeout(150); return (await button.getAttribute("aria-expanded")) === "true"; };
  const set = async (open: boolean) => { if (await isOpen() !== open) await press(button); if (await isOpen() !== open) throw new Error(`${name} does not ${open ? "open" : "close"}`); };
  return {
    press, isOpen, set,
    async common(blank: () => Promise<void>) {
      await set(true);
      await shot(`${name}-1打开`);
      await blank();
      check(`${at}, ${name}: a press on an empty place closes it`, !(await isOpen()));
      await shot(`${name}-2点外面后`);
      await set(true);
      await button.evaluate((b: any) => { b.blur(); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true })); });
      check(`${at}, ${name}: Esc that gives up a word being composed leaves it`, await isOpen());
      await set(true);
      await page.keyboard.press("Escape");
      const closed = !(await isOpen());
      check(`${at}, ${name}: Esc closes it`, closed);
      check(`${at}, ${name}: after Esc the button has the focus`, closed && await button.evaluate((b: any) => b === document.activeElement));
      await set(false);
      await button.focus();
      await page.keyboard.press("Enter");
      check(`${at}, ${name}: Enter opens it`, await isOpen());
      await page.keyboard.press(engine === "webkit" ? "Alt+Tab" : "Tab");
      console.log(`note ${side} ${engine}: ${at}, ${name}: Tab leads to`, JSON.stringify(await page.evaluate(() => (document.activeElement as HTMLElement).innerText?.slice(0, 30))), "open:", await isOpen());
      await page.keyboard.press("Escape");
      check(`${at}, ${name}: Esc from inside it goes back to the button`, !(await isOpen()) && await button.evaluate((b: any) => b === document.activeElement));
      await set(false);
    },
  };
}
const visible = (l: any) => l.waitFor({ state: "visible", timeout: 4_000 }).then(() => true, () => false);
const wide = (page: any) => page.evaluate(() => [document, ...document.querySelectorAll("main")].flatMap((n: any) => { const e = n.documentElement ?? n; return e.scrollWidth > e.clientWidth + 1 ? [[e.tagName, e.scrollWidth, e.clientWidth]] : []; }));

const walk = async (lang: Lang, width: number) => {
  const w = W[lang], phone = width < 700, at = `${width}, ${lang}`;
  const side_ = async (page: any) => {
    await page.goto(`${SITE}/home`, { waitUntil: "load" });
    await page.locator("h1").waitFor();
    await page.waitForTimeout(500);
    const drawer = page.getByRole("button", { name: w.drawer, exact: true });
    if (phone) await drawer.tap();
    const aside = page.locator("aside:visible");
    await aside.waitFor();
    return { aside, spaces: aside.locator("button[aria-expanded]").first(), account: aside.locator("button[aria-expanded]").last(), row: aside.getByRole("link", { name: w.knowledge, exact: true }) };
  };
  await step("侧边栏", "two", lang, width, async (page, shot) => {
    const { aside, spaces, account, row } = await side_(page);
    for (const [name, button] of [["空间菜单", spaces], ["账号菜单", account]] as const) {
      const menu = menuOf(page, name, button, phone, shot, at);
      await menu.common(async () => { const r = await row.boundingBox(); await (phone ? page.touchscreen.tap(r.x + 40, r.y + 160) : page.mouse.click(r.x + 40, r.y + 160)); });
      check(`${at}, ${name}: the sidebar itself is still there`, await aside.isVisible());
    }
    await menuOf(page, "空间菜单", spaces, phone, shot, at).set(true);
    await menuOf(page, "x", account, phone, shot, at).press(account);
    await page.waitForTimeout(200);
    check(`${at}: opening one menu closes the other`, (await spaces.getAttribute("aria-expanded")) === "false" && (await account.getAttribute("aria-expanded")) === "true");
  });
  // A real press: down, held as a person holds it, up. What moves away in between is missed.
  const pressAt = async (page: any, l: any) => {
    const b = await l.boundingBox(), x = b.x + Math.min(b.width / 2, 40), y = b.y + b.height / 2;
    if (!(await l.evaluate((e: any, [px, py]: number[]) => { const top = document.elementFromPoint(px, py); return e === top || e.contains(top); }, [x, y]))) throw new Error("the button is covered");
    if (phone) return page.touchscreen.tap(x, y);
    await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up();
  };
  for (const [i, name] of ["空间菜单", "账号菜单"].entries()) for (const target of ["知识库", ...(engine === "firefox" && !phone ? ["知识库", "知识库", "知识库", "知识库"] : []), ...(i ? ["新建"] : []), ...(phone ? [] : ["切换语言"]), ...(phone || i ? [] : ["收起侧边栏"])]) await step(`${name}外的${target}`, "two", lang, width, async (page, shot) => {
    const s = await side_(page), button = i ? s.account : s.spaces;
    await menuOf(page, name, button, phone, shot, at).set(true);
    const other = page.locator("header .lang button[aria-pressed=false]");
    await pressAt(page, target === "知识库" ? s.row : target === "新建" ? s.aside.getByRole("button", { name: w.create, exact: true }) : target === "切换语言" ? other : s.aside.getByRole("button", { name: w.collapse, exact: true }));
    const did = target === "知识库" ? await page.waitForURL(/\/knowledge/, { timeout: 5_000 }).then(() => true, () => false)
      : target === "新建" ? await visible(page.locator("dialog[open]"))
      : target === "切换语言" ? await page.waitForFunction((l: string) => document.documentElement.lang !== l, lang === "zh" ? "zh-CN" : "en", { timeout: 5_000 }).then(() => true, () => false)
      : await s.aside.waitFor({ state: "hidden", timeout: 5_000 }).then(() => true, () => false);
    check(`${at}, ${name}: one press on ${target} outside does what it says`, did, [page.url(), await page.evaluate(() => (window as any).seen).catch(String)]);
    await page.waitForTimeout(300);
    check(`${at}, ${name}: and the menu is closed`, !(await page.locator("aside:visible button[aria-expanded=true]").count()));
  });
  await step("账号菜单放得下", "two", lang, width, async (page, shot) => {
    for (const height of [phone ? 844 : 900, 560, 390]) {
      await page.setViewportSize({ width, height });
      const { aside, account } = await side_(page);
      await account.scrollIntoViewIfNeeded();
      await (phone ? account.tap() : account.click());
      await page.waitForTimeout(200);
      for (const l of [aside.getByRole("link", { name: w.account, exact: true }), aside.getByRole("button", { name: w.out, exact: true })]) {
        const seen = await l.evaluate((e: any) => { const r = e.getBoundingClientRect(), a = e.closest("aside").getBoundingClientRect(); return { text: e.innerText, inside: r.top >= a.top && r.bottom <= Math.min(a.bottom, innerHeight) && r.left >= a.left && r.right <= a.right, onTop: [r.left + 20, r.right - 20].every((x) => { const top = document.elementFromPoint(x, r.top + r.height / 2); return e === top || e.contains(top); }) }; });
        check(`${at}, height ${height}: "${seen.text}" in the menu of the account is neither cut nor covered`, seen.inside && seen.onTop, seen);
      }
      await shot(`账号菜单-高${height}`);
    }
  });
  if (!phone) await step("账号菜单旁边的行", "two", lang, width, async (page) => {
    const { aside, account } = await side_(page), settings = aside.locator('a[href="/settings"]'), was = await settings.boundingBox();
    await account.click();
    await page.waitForTimeout(150);
    const now = await settings.boundingBox();
    check(`${at}, 账号菜单: opening it moves no row of the sidebar`, was.y === now.y, [was, now]);
  });
  await step("选一项", "two", lang, width, async (page, shot) => {
    let s = await side_(page);
    const press = (l: any) => (phone ? l.tap() : l.click());
    await press(s.account);
    await press(s.aside.getByRole("link", { name: w.account, exact: true }));
    check(`${at}: the account's page opens`, await page.waitForURL(/settings\/account/).then(() => true, () => false));
    if (!phone) check(`${at}: and the menu is closed`, (await s.account.getAttribute("aria-expanded")) === "false");
    s = await side_(page);
    await press(s.spaces);
    const [current, other] = (await s.spaces.innerText()).includes("示例公司") ? ["示例公司", "第二家公司"] : ["第二家公司", "示例公司"];
    await press(s.aside.locator("form button", { hasText: other }));
    await page.waitForTimeout(2_000);
    if (phone) check(`${at}: the other space was chosen and the drawer closed`, !(await page.locator("aside:visible").count()));
    else check(`${at}: the other space was chosen and the menu closed`, (await s.spaces.innerText()).includes(other) && (await s.spaces.getAttribute("aria-expanded")) === "false", [current, await s.spaces.innerText()]);
    await shot("空间菜单-3换了空间");
    s = await side_(page);
    await press(s.account);
    await press(s.aside.getByRole("button", { name: w.out, exact: true }));
    check(`${at}: signing out works`, await page.waitForURL(/\/login/).then(() => true, () => false), page.url());
  });

  for (const [what, path] of [["幻灯片", "/slides/s1"], ["自由页面", "/pages/p1"]]) await step(`更多-${what}`, "two", lang, width, async (page, shot) => {
    await page.goto(SITE + path, { waitUntil: "load" });
    await page.locator("iframe").first().waitFor();
    await page.waitForTimeout(1_500);
    const button = page.getByRole("button", { name: w.more, exact: true }), name = `更多-${what}`, menu = menuOf(page, name, button, phone, shot, at);
    await menu.common(async () => { const m = await page.locator("main").boundingBox(); await (phone ? page.touchscreen.tap(m.x + 60, m.y + (path === "/pages/p1" ? 6 : 34)) : page.mouse.click(m.x + 60, m.y + (path === "/pages/p1" ? 6 : 34))); });
    const frame = page.locator("main iframe:visible").first();
    for (const [turn, dx, dy] of [["first", 0.3, 0.5], ["second", 0.25, 0.6], ["third, on an empty place", 0.06, 0.92]] as const) {
      await menu.set(true);
      const b = await frame.boundingBox(), x = b.x + b.width * dx, y = b.y + b.height * dy;
      await (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y, { delay: 120 }));
      check(`${at}, ${name}: a press in the preview closes it (${turn})`, !(await menu.isOpen()));
      if (turn === "first") await shot(`${name}-3点预览后`);
    }
    await menu.set(true);
    await pressAt(page, page.getByRole("button", { name: phone ? w.tools : w.share, exact: true }).first());
    await page.waitForTimeout(400);
    const opened = phone ? await page.locator(`aside[aria-label="${w.tools}"]`).isVisible() : await visible(page.locator("dialog[open]"));
    check(`${at}, ${name}: one press on a button outside does what it says and closes the menu`, opened && !(await menu.isOpen()), [opened]);
    if (phone) await page.locator("header ~ button").last().tap({ position: { x: 20, y: 400 } }); else await page.locator("dialog[open] button").first().click();
    await page.waitForTimeout(300);
    await menu.set(true);
    await menu.press(page.getByRole("menu").getByRole("menuitem", { name: w.versions, exact: true }));
    check(`${at}, ${name}: choosing an item opens its window and closes the menu`, await visible(page.locator("dialog[open]")) && !(await menu.isOpen()));
  });

  await step("首页", null, lang, width, async (page, shot) => {
    const read = async (path: string) => {
      const r = await page.goto(SITE + path, { waitUntil: "load" }), sent: string = await r.text(), cache = r.headers()["cache-control"] ?? "";
      const links = (await page.evaluate(() => [...document.querySelectorAll("a")].map((a) => [a.innerText.replace("•", "").trim(), a.getAttribute("href")]))) as [string, string][];
      return { sent: sent.replace(/<script[\s\S]*?<\/script>/g, ""), all: sent, cache, enters: links.filter(([n]) => n === w.enter).map(([, h]) => h), old: links.filter(([n]) => [w.signIn, w.start, w.have, w.signUp].includes(n as never)).map(([n, h]) => `${n} ${h}`) };
    };
    const OLD = [`${w.signIn} /login`, `${w.start} /login?mode=register`, `${w.start} /login?mode=register`, `${w.start} /login?mode=register`, `${w.have} /login`, `${w.signIn} /login`, `${w.signUp} /login?mode=register`];
    const signedOut = async (what: string, path = "/") => { const p = await read(path); check(`${at}, home page, ${what}: as it was`, JSON.stringify(p.old) === JSON.stringify(OLD) && !p.enters.length && !p.sent.includes(w.enter), [p.old, p.enters]); };
    await signedOut("signed out");
    await page.waitForTimeout(900);
    await shot("首页-1没登录");
    if (lang === "zh") await signedOut("signed out, /zh", "/zh");
    const as = async (who: string) => page.context().addCookies([{ name: COOKIE, value: await sessionOf(who), url: SITE }]);
    await as("gone");
    await signedOut("a sign-in that no longer counts");
    await as("two");
    for (const path of lang === "zh" ? ["/", "/zh"] : ["/"]) {
      const p = await read(path);
      check(`${at}, home page ${path}, signed in: four ways in, all to /home, and none of the old ones, already in what the server sent`, p.enters.length === 4 && p.enters.every((h) => h === "/home") && !p.old.length && p.sent.split(`>${w.enter}<`).length === 5 && !p.sent.includes(`>${w.start}<`), [p.enters, p.old]);
      check(`${at}, home page ${path}, signed in: nothing says who it is`, !/陈晨|two@example|示例公司/.test(p.all));
      check(`${at}, home page ${path}, signed in: no shared cache may keep it`, /private/.test(p.cache) && /no-store/.test(p.cache), p.cache);
    }
    await read("/");
    await page.waitForTimeout(900);
    await shot("首页-2登录后");
    check(`${at}, home page, signed in: nothing is pushed sideways`, !(await wide(page)).length, await wide(page));
    const bar = await page.locator(".hero-signin").evaluate((b: any) => { const r = b.getBoundingClientRect(); return { h: r.height, right: r.right, w: innerWidth, lines: Math.round((r.height - 20) / parseFloat(getComputedStyle(b).lineHeight)) }; });
    check(`${at}, home page, signed in: the button in the bar is on one line and on the screen`, bar.lines <= 1 && bar.right <= bar.w, bar);
    await page.locator("footer").scrollIntoViewIfNeeded();
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await shot("首页-3登录后页脚");
    for (const [i, name] of w.kept.entries()) {
      await read("/");
      await page.locator("main a", { hasText: name }).nth(i === 1 && lang === "en" ? 4 : 0).click();
      check(`${at}, home page, signed in: "${name}" ends at /home`, await page.waitForURL(/\/home$/, { timeout: 8_000 }).then(() => true, () => false), page.url());
    }
    await read("/");
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator(".hero-signin").click();
    check(`${at}, home page, signed in: one press on the button in the bar opens the workspace`, await page.waitForURL(/\/home$/, { timeout: 8_000 }).then(() => true, () => false), page.url());
  });

  await step("筛选框", "one", lang, width, async (page, shot) => {
    for (const [i, path] of ["/home", "/home?department=big&period=2026-Q4"].entries()) {
      await page.goto(SITE + path, { waitUntil: "load" });
      await page.locator("h1").waitFor();
      const pushed = await wide(page), boxes = await page.locator("main select").evaluateAll((all: any[]) => all.filter((s) => s.getAttribute("aria-label")).map((s) => ({ name: s.getAttribute("aria-label"), width: s.getBoundingClientRect().width, right: s.getBoundingClientRect().right, title: s.title, list: [...s.options].map((o: any) => o.text) })));
      check(`${at}, filters ${i ? "chosen" : "open"}: the page does not slide sideways`, !pushed.length, pushed);
      check(`${at}, filters ${i ? "chosen" : "open"}: no wider than 200`, boxes.length >= 2 && boxes.every((b: any) => b.width <= 200.5 && b.right <= width), boxes);
      const dept = boxes.find((b: any) => b.name === w.dept);
      check(`${at}, filters ${i ? "chosen" : "open"}: the whole name is in the list${i ? " and in the tooltip" : ""}`, dept?.list.some((n: string) => n.endsWith("（含售后服务与技术支持）")) && (!i || dept.title.endsWith("（含售后服务与技术支持）")), dept);
      await page.locator("main select").first().scrollIntoViewIfNeeded();
      await shot(`筛选框-${i ? "2选了长名字" : "1没选"}`);
    }
  });
};
// Firefox one window at a time: presses in several at once were lost or came twice, on main too
for (const lang of ["zh", "en"] as const) if (engine === "firefox") for (const width of [1440, 390]) await walk(lang, width); else await Promise.all([1440, 390].map((width) => walk(lang, width)));
for (const [lang, width] of [["zh", 1440], ["en", 390]] as const) await step("点外面20遍", "two", lang, width, async (page) => {
  const phone = width < 700;
  let kept = 0, lost = 0;
  for (let i = 0; i < 20; i++) {
    await page.goto(`${SITE}/home`, { waitUntil: "load" });
    await page.waitForTimeout(400);
    if (phone) await page.getByRole("button", { name: W[lang].drawer, exact: true }).tap();
    const aside = page.locator("aside:visible"), button = i % 2 ? aside.locator("button[aria-expanded]").last() : aside.locator("button[aria-expanded]").first(), row = aside.getByRole("link", { name: W[lang].knowledge, exact: true });
    await (phone ? button.tap() : button.click());
    if ((await button.getAttribute("aria-expanded")) !== "true") { kept++; console.log(`note ${side} ${engine}: did not open`, JSON.stringify(await page.evaluate(() => (window as any).seen))); continue; }
    const b = await row.boundingBox();
    if (phone) await page.touchscreen.tap(b.x + 40, b.y + 18); else { await page.mouse.move(b.x + 40, b.y + 18); await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up(); }
    if (!(await page.waitForURL(/\/knowledge/, { timeout: 5_000 }).then(() => true, () => false))) { lost++; console.log(`note ${side} ${engine}: press lost`, JSON.stringify(await page.evaluate(() => (window as any).seen))); }
  }
  check(`${width}, ${lang}: 20 times over, one press on 知识库 outside an open menu opens it`, !lost && !kept, { lost, kept });
});
for (const width of [375, 360, 320]) await step("窄手机首页", "two", "en", width, async (page, shot) => {
  await page.goto(SITE, { waitUntil: "load" });
  await page.waitForTimeout(900);
  console.log(`note ${side} ${engine}: ${width}, en, the bar:`, JSON.stringify(await page.locator(".hero-signin").evaluate((b: any) => { const r = b.getBoundingClientRect(); return [r.height, r.right]; })), "sideways:", JSON.stringify(await wide(page)));
  if (width >= 360) check(`${width}, en, home page, signed in: the button in the bar is on one line`, await page.locator(".hero-signin").evaluate((b: any) => b.getBoundingClientRect().height < 45 && b.getBoundingClientRect().right <= innerWidth));
  await shot("首页-2登录后");
});
await browser.close();
console.log(`checks (${side} ${engine}): ran ${ran}, passed ${passed}, broke off ${broke}`);
process.exit(side === "before" || (ran === passed && !broke) ? 0 : 1);
