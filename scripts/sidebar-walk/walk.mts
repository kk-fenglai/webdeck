// Temporary: the sidebar in a real browser against a production build.   walk.mts chromium | firefox | webkit
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", engine = process.argv[2];
let ran = 0, passed = 0, broke = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${engine}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 600)); };
const WORDS = {
  zh: { mine: "我的工程", add: "新建工程", button: "+ 新建", recent: "最近", shared: "分享给我的", knowledge: "知识库", dashboard: "看板", settings: "设置", account: "个人账号", out: "退出", hide: "收起侧边栏", show: "展开侧边栏", menu: "打开菜单", file: "中文" },
  en: { mine: "My projects", add: "New project", button: "+ New", recent: "Recent", shared: "Shared with me", knowledge: "Knowledge base", dashboard: "Dashboard", settings: "Settings", account: null, out: "Sign out", hide: "Collapse sidebar", show: "Expand sidebar", menu: "Open menu", file: "英文" },
} as const;
type Lang = keyof typeof WORDS;
const browser = await web("playwright-core")[engine].launch();

async function open(who: string, lang: Lang, phone: boolean, size?: { width: number; height: number }, scale?: number) {
  const context = await browser.newContext({ viewport: size ?? (phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }), deviceScaleFactor: scale ?? (phone ? 2 : 1), colorScheme: "light", locale: lang === "zh" ? "zh-CN" : "en-US", timezoneId: "Asia/Shanghai", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  const session = await encode({ token: { sub: who }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], [COOKIE, session]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (e: any) => console.log(`note ${engine}: page error`, String(e).slice(0, 300)));
  const w = WORDS[lang], side = page.locator("aside.bg-sidebar:visible");
  const dialog = page.locator("dialog[open]");
  const home = async (path = "/home") => { await page.goto(SITE + path, { waitUntil: "load" }); await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => {}); };
  return {
    page, w, side, dialog, home, end: () => context.close(),
    menu: async () => { if (phone) { await page.getByRole("button", { name: w.menu }).click(); await side.waitFor(); } },
    /** The button in its row: whole, on one line, as high to click as the row, and easy to tell from what is behind it. */
    button: async (at: string) => {
      const add = side.getByRole("button", { name: w.add, exact: true }), row = side.getByRole("link", { name: w.mine, exact: true });
      const got = await add.evaluate((b: HTMLElement) => {
        const pill = b.firstElementChild as HTMLElement, box = b.getBoundingClientRect(), p = pill.getBoundingClientRect(), css = getComputedStyle(pill), parent = b.parentElement!, words = parent.querySelector("a span")!;
        const link = parent.querySelector("a")!.getBoundingClientRect(), hits = [box.top + 1, box.bottom - 1].every((y) => b.contains(document.elementFromPoint(box.x + box.width / 2, y)));
        return { text: pill.innerText, lines: pill.getClientRects().length, height: p.height, line: parseFloat(css.fontSize), rowFont: parseFloat(getComputedStyle(words).fontSize), fill: css.backgroundColor, border: parseFloat(css.borderTopWidth),
          tall: box.height, rowTall: parent.getBoundingClientRect().height, hits, cut: words.scrollWidth > words.clientWidth || pill.scrollWidth > pill.clientWidth + 1, apart: link.right <= box.left + 0.5, inside: p.right <= parent.getBoundingClientRect().right };
      });
      check(`${at}: ${w.button} is whole, on one line, and nothing is cut`, got.text === w.button && got.height < 30 && !got.cut && got.apart && got.inside && await row.innerText() === w.mine, got);
      check(`${at}: it is smaller than the words of the row, with a border`, got.line < got.rowFont && got.border > 0, got);
      check(`${at}: it can be clicked over the whole height of the row`, got.tall === got.rowTall && got.hits, got);
      return got;
    },
    /** The first rows, four times as large. */
    close: async (name: string) => {
      if (engine !== "chromium") return;
      const data: Buffer = await page.screenshot({ type: "jpeg", quality: 80, clip: { x: 0, y: 52, width: 260, height: 90 } });
      appendFileSync(`/tmp/shots-${engine}.txt`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT 按钮放大-${w.file}${name} ${i} ${d}\n`).join(""));
    },
    shot: async (name: string) => {
      if (engine !== "chromium") return;
      await page.waitForTimeout(700);
      const data: Buffer = await page.screenshot({ type: "jpeg", quality: 70 });
      appendFileSync(`/tmp/shots-${engine}.txt`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${phone ? "手机" : "电脑"}-${w.file}-${name} ${i} ${d}\n`).join(""));
    },
    /** Everything in the sidebar whose middle a click would not reach. */
    hidden: (): Promise<string[]> => side.evaluate((aside: Element) => [...aside.querySelectorAll("a,button")].filter((e) => {
      e.scrollIntoView({ block: "nearest" });
      const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return r.right > aside.getBoundingClientRect().right || !at || !e.contains(at);
    }).map((e) => e.getAttribute("aria-label") ?? e.textContent ?? "?")),
  };
}
const step = async (name: string, args: Parameters<typeof open>, run: (d: Awaited<ReturnType<typeof open>>) => Promise<void>) => {
  const d = await open(...args);
  try { await run(d); } catch (e) { broke++; console.log(`FAIL ${engine}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 700)); await d.shot(`断在-${name}`).catch(() => {}); }
  await d.end();
};
const PLACES = [["mine", "/home?view=mine"], ["settings", "/settings"]] as const;

await Promise.all((["zh", "en"] as const).map(async (lang) => {
  for (const phone of [false, true]) for (const who of ["admin"]) {
    const at = `${phone ? "phone" : "computer"}, ${lang}, ${who}`;
    await step(at, [who, lang, phone], async (d) => {
      const { page, w, side, dialog } = d;
      await d.home(); await d.menu();
      const names = await side.evaluate((a: Element) => [...a.querySelectorAll("a,button")].map((e) => e.getAttribute("aria-label") ?? e.textContent));
      const from = names.indexOf(w.mine);
      check(`${at}: the order`, JSON.stringify(names.slice(from, from + 7)) === JSON.stringify([w.mine, w.add, w.recent, w.shared, w.knowledge, w.dashboard, w.settings]), names);
      const ys = await Promise.all([w.mine, w.recent, w.shared, w.knowledge, w.dashboard, w.settings].map(async (n) => (await side.getByRole("link", { name: n, exact: true }).boundingBox()).y));
      check(`${at}: and on the screen from the top down`, ys.every((y, i) => !i || y > ys[i - 1]), ys);
      check(`${at}: /home still opens 最近`, await side.locator('[aria-current="page"]').innerText() === w.recent);
      check(`${at}: nothing is covered`, (await d.hidden()).length === 0, await d.hidden());
      if (who === "admin") await d.shot("1-首页");

      const add = side.getByRole("button", { name: w.add, exact: true });
      check(`${at}: the + shows its words`, await add.isVisible() && await add.getAttribute("title") === w.add);
      await d.button(at);
      await add.click(); await dialog.waitFor();
      check(`${at}: + opens the window and stays on the page`, page.url() === `${SITE}/home` && await dialog.getByText(w.add, { exact: true }).first().isVisible(), page.url());
      if (phone) check(`${at}: the menu is closed behind it`, await side.count() === 0);
      if (who === "admin") await d.shot("2-点加号以后");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });

      for (const [key, path] of PLACES) {
        await d.menu();
        await side.getByRole("link", { name: w[key], exact: true }).click();
        await page.waitForURL(SITE + path);
        if (phone) await side.waitFor({ state: "hidden" });
        await d.menu();
        await page.waitForFunction((n: string) => [...document.querySelectorAll('aside [aria-current="page"]')].some((e) => e.textContent === n && (e as HTMLElement).offsetParent), w[key]);
        check(`${at}: ${key} opens ${path} and no window`, await dialog.count() === 0 && await side.locator('[aria-current="page"]').count() === 1);
        if (key === "mine") { await d.button(`${at}, row marked`); await d.shot("3-我的工程选中"); }
        if (phone) { await page.mouse.click(380, 600); await side.waitFor({ state: "hidden" }); }
      }

      await d.menu();
      const account = side.locator("button[aria-expanded]").last();
      await account.click();
      await side.getByRole("button", { name: w.out, exact: true }).waitFor();
      check(`${at}: with the account's menu open nothing is covered`, (await d.hidden()).length === 0, await d.hidden());
      if (who === "admin") await d.shot("4-账号菜单打开");
      await side.locator('a[href="/settings/account"]').click();
      await page.waitForURL(`${SITE}/settings/account`);
      check(`${at}: the account's own page opens from there`, true);

      if (!phone) {
        await d.home();
        await side.getByRole("button", { name: w.hide }).click();
        check(`${at}: collapsed, only the button to expand is left`, await side.count() === 0);
        if (who === "admin") await d.shot("5-收起");
        await page.getByRole("button", { name: w.show }).click();
        check(`${at}: expanded, all of it is back`, await side.getByRole("link").count() === 6 && await side.getByRole("button", { name: w.add, exact: true }).isVisible());
      }
    });
  }

  await step(`keyboard, ${lang}`, ["member", lang, false], async ({ page, w, side, dialog, home, shot }) => {
    await home();
    await side.getByRole("button", { name: w.hide }).focus();
    const seen: (string | null)[] = [];
    // Safari's Tab goes to links only with Option held
    const tab = engine === "webkit" ? "Alt+Tab" : "Tab";
    const focused = () => page.evaluate(() => document.activeElement!.getAttribute("aria-label") ?? document.activeElement!.textContent);
    for (let i = 0; i < 7; i++) { await page.keyboard.press(tab); seen.push(await focused()); if (i === 1) await shot("6-键盘走到加号"); }
    check(`keyboard, ${lang}: Tab goes through every row and the +`, JSON.stringify(seen) === JSON.stringify([w.mine, w.add, w.recent, w.shared, w.knowledge, w.dashboard, w.settings]), seen);
    await side.getByRole("button", { name: w.add, exact: true }).focus();
    await page.keyboard.press("Enter"); await dialog.waitFor();
    check(`keyboard, ${lang}: Enter on the + opens the window only`, page.url() === `${SITE}/home`);
    await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
    await side.getByRole("link", { name: w.mine, exact: true }).focus();
    await page.keyboard.press("Enter"); await page.waitForURL(`${SITE}/home?view=mine`);
    check(`keyboard, ${lang}: Enter on the row opens the list only`, await dialog.count() === 0);
  });

  await step(`looks, ${lang}`, ["member", lang, false, undefined, 4], async (d) => {
    const { page, w, side, home } = d, add = side.getByRole("button", { name: w.add, exact: true });
    await home(); await page.waitForTimeout(500); await d.close("");
    await home("/home?view=mine"); const still = await d.button(`looks, ${lang}, row marked`); await d.close("-选中");
    await add.hover(); await page.waitForTimeout(400); const over = await d.button(`looks, ${lang}, under the mouse`); await d.close("-鼠标");
    const behind = await add.evaluate((b: Element) => getComputedStyle(b.parentElement!).backgroundColor);
    check(`looks, ${lang}: the button stands out from the marked row, under the mouse too`, still.fill !== behind && over.fill !== behind && over.fill !== still.fill, [still.fill, over.fill, behind]);
    await page.mouse.move(700, 500);
    await side.getByRole("link", { name: w.mine, exact: true }).focus(); await page.keyboard.press(engine === "webkit" ? "Alt+Tab" : "Tab"); await page.waitForTimeout(300);
    const ring = await add.evaluate((b: Element) => [document.activeElement === b, getComputedStyle(b).outlineStyle]);
    check(`looks, ${lang}: Tab reaches it, with a ring around it`, ring[0] === true && ring[1] !== "none", ring);
    await d.close("-键盘");
  });

  for (const [name, phone, size] of [["很矮的窗口", false, { width: 1200, height: 320 }], ["横过来", true, { width: 667, height: 300 }], ["320宽", true, { width: 320, height: 640 }], ["名字很长", false, undefined], ["名字很长", true, undefined]] as const)
    await step(`${name}, ${phone}, ${lang}`, ["long", lang, phone, size], async (d) => {
      await d.home(); await d.menu();
      await d.shot(`7-${name}`);
      if (name === "320宽") await d.button(`320 wide, ${lang}`);
      check(`${name}, ${phone ? "phone" : "computer"}, ${lang}: everything can be reached`, (await d.hidden()).length === 0, await d.hidden());
      await d.side.locator("button[aria-expanded]").last().click();
      check(`${name}, ${phone ? "phone" : "computer"}, ${lang}: with the account's menu too`, (await d.hidden()).length === 0, await d.hidden());
      check(`${name}, ${phone ? "phone" : "computer"}, ${lang}: nothing is pushed sideways`, await d.side.evaluate((a: Element) => a.scrollWidth <= a.clientWidth));
      await d.shot(`8-${name}-账号菜单打开`);
    });
}));
await browser.close();
console.log(`checks (${engine}): ran ${ran}, passed ${passed}, broke off ${broke}`);
process.exit(ran === passed && !broke ? 0 : 1);
