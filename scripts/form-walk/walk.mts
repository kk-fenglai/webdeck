// Temporary: the window for a new project, in a real browser against a production build. This branch is never merged.
//   SIDE=before | after   walk.mts chromium | firefox | webkit
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks } from "../../apps/web/lib/db/schema";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", engine = process.argv[2], side = process.env.SIDE!, after = side === "after";
const sessionOf = (sub: string) => encode({ token: { sub }, secret: process.env.AUTH_SECRET!, salt: COOKIE }) as Promise<string>;
let ran = 0, passed = 0, broke = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${side} ${engine}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 600)); };
const note = (what: string, more: unknown = "") => console.log(`note ${side} ${engine}: ${what}`, JSON.stringify(more)?.slice(0, 600));
type Lang = "zh" | "en";
const W = {
  zh: { create: "新建工程", drawer: "打开菜单", name: "工程名称", slides: "幻灯片", page: "自由页面", dept: "部门（可不选）", period: "时间段", cancel: "取消", go: "创建并进入工作台", import: "已有做好的网页？粘贴或上传", slidesNote: "一页一页的，能放映，也能导出 PDF。", pageNote: "一整张网页，往下滑着看。", failed: "创建失败，请重试", signIn: "登录", knowledge: "知识库", file: "中文" },
  en: { create: "New project", drawer: "Open menu", name: "Project name", slides: "Slides", page: "Free page", dept: "Department (optional)", period: "Period", cancel: "Cancel", go: "Create and open the studio", import: "Already have a finished page? Paste or upload it", slidesNote: "Page by page. Present it or export a PDF.", pageNote: "One long page that scrolls.", failed: "Couldn't create it. Please try again.", signIn: "Sign in", knowledge: "Knowledge base", file: "英文" },
} as const;
const browser = await web("playwright-core")[engine].launch();
const mine = (who: string) => db.select().from(decks).where(eq(decks.ownerId, who));

async function step(name: string, lang: Lang, width: number, space: "dept" | "solo", signedIn: boolean, run: (c: any) => Promise<void>) {
  const phone = width < 700, w = W[lang], who = `${engine}-${lang}-${width}-${space}`, at = `${width}, ${lang}, ${space === "dept" ? "有部门" : "没有部门"}, ${name}`;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, colorScheme: "light", locale: lang === "zh" ? "zh-CN" : "en-US", timezoneId: "Asia/Shanghai", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], ...(signedIn ? [[COOKIE, await sessionOf(who)]] : [])].map(([n, value]) => ({ name: n, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  page.on("pageerror", (e: any) => note("page error", String(e).slice(0, 300)));
  const shot = async (n: string) => {
    if (engine !== "chromium" && !n.startsWith("断在") && !(engine === "webkit" && lang === "en" && phone)) return;
    await page.waitForTimeout(300);
    const data: Buffer = await page.screenshot({ type: "jpeg", quality: 72 });
    appendFileSync(`/tmp/shots-${side}-${engine}.txt`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${engine === "chromium" ? "" : engine + "-"}${after ? "改后" : "改前"}-${phone ? "手机" : "电脑"}${phone && width !== 390 ? width : ""}-${w.file}-${n} ${i} ${d}\n`).join(""));
  };
  const box = page.locator("dialog[open]"), press = (l: any) => (phone ? l.tap() : l.click());
  const kind = (k: "slides" | "page") => box.getByRole("button", { name: w[k], exact: true });
  const c = {
    page, context, box, w, who, at, phone, shot, press, kind,
    name: box.getByLabel(w.name), dept: box.getByLabel(w.dept), period: box.getByLabel(w.period, { exact: true }), go: box.locator("button[type=submit]"), cancel: box.getByRole("button", { name: w.cancel, exact: true }),
    chosen: () => box.locator(".lang button[aria-pressed=true]").innerText(),
    open: async () => {
      await page.goto(`${SITE}/home`, { waitUntil: "load" });
      await page.waitForTimeout(600);
      if (phone) await press(page.getByRole("button", { name: w.drawer, exact: true }));
      await press(page.locator("aside:visible").getByRole("button", { name: w.create, exact: true }));
      await box.waitFor();
      if (space === "dept") await box.locator("select").waitFor();
    },
    shows: (l: any) => l.waitFor({ state: "visible", timeout: 4_000 }).then(() => true, () => false),
    rect: () => box.evaluate((d: any) => { const r = d.getBoundingClientRect(); return [r.top, r.height].map(Math.round); }),
  };
  try { await run(c); } catch (e) { broke++; console.log(`FAIL ${side} ${engine}: ${at} broke off`, String((e as Error).stack ?? e).slice(0, 700), page.url()); await shot(`断在-${name}`).catch(() => {}); }
  await context.close();
}
/** Room to the left and right of the two buttons inside the window, and whether a word is cut. */
const footer = async ({ box, check: _, at, w }: any) => {
  const r = await box.evaluate((d: any) => {
    const b = d.getBoundingClientRect(), all = [...d.querySelector("form").lastElementChild.children].map((e: any) => { const r = e.getBoundingClientRect(); return { left: r.left - b.left, right: b.right - r.right, top: r.top, font: getComputedStyle(e).fontSize, cut: e.scrollWidth > e.clientWidth }; });
    return { left: Math.min(...all.map((a: any) => a.left)), right: Math.min(...all.map((a: any) => a.right)), all, sideways: [...d.querySelectorAll("*")].some((e: any) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible" && e.tagName !== "INPUT") };
  });
  return r;
};

const walk = async (lang: Lang, width: number) => {
  await step("填好再换类型", lang, width, "dept", true, async (c) => {
    const { page, box, w, at, shot, press, kind } = c;
    await c.open();
    check(`${at}: the cursor is in the name`, await c.name.evaluate((e: any) => e === document.activeElement));
    await page.keyboard.type("春季展会");
    await shot("1打开窗口");
    const f = await footer(c);
    check(`${at}: the buttons keep the same distance on both sides`, c.phone ? Math.abs(f.left - f.right) < 1.5 && f.left > 15 : f.right > 15 && f.left > 15, f);
    check(`${at}: nothing is cut or slides sideways, and the letters are as large as on a computer`, !f.sideways && f.all.every((b: any) => !b.cut && b.font === "14px"), f);
    await c.dept.selectOption("sales");
    await c.period.fill("2026-Q3");
    await shot("2幻灯片选了部门");
    if (!after) {
      await press(kind("page"));
      await page.waitForURL(/\/pages\/new/);
      await page.locator("input[name=title]").waitFor();
      note(`${at}: after choosing a free page the name reads`, await page.locator("input[name=title]").inputValue());
      await shot("3点了自由页面");
      return;
    }
    const was = await c.rect();
    await kind("slides").focus();
    await page.keyboard.press(engine === "webkit" ? "Alt+Tab" : "Tab");
    await page.keyboard.press("Space");
    check(`${at}: the keyboard changes the kind`, (await c.chosen()) === w.page, await c.chosen());
    check(`${at}: the window neither grows nor moves`, JSON.stringify(await c.rect()) === JSON.stringify(was), [was, await c.rect()]);
    check(`${at}: a free page shows its sentence, the way to a finished page and no period`, await box.getByText(w.pageNote).isVisible() && await box.getByText(w.import).isVisible() && !(await box.getByText(w.slidesNote).isVisible()) && !(await c.period.isVisible()));
    check(`${at}: name and department are still there`, (await c.name.inputValue()) === "春季展会" && (await c.dept.inputValue()) === "sales");
    await shot("3选了自由页面");
    if (engine === "chromium") {
      const cdp = await page.context().newCDPSession(page), { nodes } = await cdp.send("Accessibility.getFullAXTree");
      const heard = nodes.filter((n: any) => n.role?.value === "button" && [w.slides, w.page].includes(n.name?.value) && n.properties?.some((p: any) => p.name === "pressed")).map((n: any) => [n.name.value, n.properties.find((p: any) => p.name === "pressed").value.value, n.description?.value]);
      const last = heard.slice(-2);
      check(`${at}: a screen reader is told which is chosen, and each one's sentence`, JSON.stringify(last) === JSON.stringify([[w.slides, "false", w.slidesNote], [w.page, "true", w.pageNote]]), heard);
    }
    await press(kind("slides"));
    check(`${at}: back at slides the period is as typed`, (await c.period.inputValue()) === "2026-Q3" && await c.period.isVisible() && await box.getByText(w.slidesNote).isVisible() && !(await box.getByText(w.import).isVisible()));
    check(`${at}: the window is where it was`, JSON.stringify(await c.rect()) === JSON.stringify(was), [was, await c.rect()]);
    await c.period.fill("");
    const blocked = await c.go.isDisabled();
    await press(kind("page"));
    check(`${at}: an empty period holds back slides, not a free page`, blocked && await c.go.isEnabled());
  });

  for (const space of ["dept", "solo"] as const) for (const k of ["page", "slides"] as const) {
    if (!after && k === "page") continue;
    await step(`建${k === "page" ? "自由页面" : "幻灯片"}`, lang, width, space, true, async (c) => {
      const { page, w, at, shot, press, kind, who } = c, title = `${k}-${space}`;
      await c.open();
      if (space === "solo") { check(`${at}: no department is asked for`, !(await c.dept.count())); await shot(`4没有部门`); }
      if (k === "page") await press(kind("page"));
      await c.name.fill(title);
      if (space === "dept") await c.dept.selectOption("sales");
      await c.go.dblclick().catch(() => {});
      check(`${at}: the studio opens`, await page.waitForURL(k === "page" ? /\/pages\/[\w-]{8,}/ : /\/slides\/[\w-]{8,}/, { timeout: 15_000 }).then(() => true, () => false), page.url());
      const rows = (await mine(who)).filter((d) => d.title === title);
      check(`${at}: a double press makes one, with its kind and department`, rows.length === 1 && rows[0].kind === k && rows[0].departmentId === (space === "dept" ? "sales" : null) && page.url().includes(rows[0].id), rows.map((r) => [r.kind, r.departmentId, r.period]));
      await page.waitForTimeout(800);
      if (space === "dept") await shot(`5建好${w[k]}`);
      await page.goBack();
      await page.waitForTimeout(1_200);
      check(`${at}: going back does not bring the window up`, !(await c.box.count()), page.url());
    });
  }
  if (!after) return;

  await step("建失败", lang, width, "dept", true, async (c) => {
    const { page, context, box, w, at, shot, press, kind, who } = c;
    for (const k of ["page", "slides"] as const) {
      const title = `offline-${k}`;
      await c.open();
      await press(kind(k));
      await c.name.fill(title);
      await c.dept.selectOption("sales");
      await context.setOffline(true);
      await press(c.go);
      check(`${at}, ${k}: without a connection it says so`, await c.shows(box.getByText(w.failed)));
      check(`${at}, ${k}: the window stays with all of it`, (await c.chosen()) === w[k] && (await c.name.inputValue()) === title && (await c.dept.inputValue()) === "sales" && await c.go.isEnabled());
      if (k === "page") await shot("6断网");
      await context.setOffline(false);
      await press(c.go);
      check(`${at}, ${k}: the next press makes it`, await page.waitForURL(k === "page" ? /\/pages\/[\w-]{8,}/ : /\/slides\/[\w-]{8,}/, { timeout: 15_000 }).then(() => true, () => false), page.url());
      const rows = (await mine(who)).filter((d) => d.title === title);
      check(`${at}, ${k}: and only one`, rows.length === 1, rows.length);
    }
  });

  await step("做好的网页", lang, width, "solo", true, async (c) => {
    await c.open();
    await c.press(c.kind("page"));
    await c.press(c.box.getByText(c.w.import));
    check(`${c.at}: leads to the page for it`, await c.page.waitForURL(/\/pages\/import/).then(() => true, () => false), c.page.url());
    await c.page.waitForTimeout(400);
    check(`${c.at}: and the window is closed`, !(await c.box.count()));
  });

  await step("旧地址", lang, width, "dept", true, async (c) => {
    const { page, box, w, at, shot } = c;
    await page.goto(`${SITE}/knowledge`, { waitUntil: "load" });
    await page.goto(`${SITE}/pages/new`, { waitUntil: "load" });
    check(`${at}: the window opens`, await c.shows(box));
    check(`${at}: with free page chosen and the cursor in the name`, (await c.chosen()) === w.page && await c.name.evaluate((e: any) => e === document.activeElement));
    await page.waitForTimeout(500);
    check(`${at}: the address is that of the home page`, page.url() === `${SITE}/home`, page.url());
    await shot("7旧地址");
    await page.reload({ waitUntil: "load" });
    await page.waitForTimeout(1_200);
    check(`${at}: loading again does not bring it up`, !(await box.count()));
    if (c.phone) await c.press(page.getByRole("button", { name: w.drawer, exact: true }));
    await c.press(page.locator("aside:visible").getByRole("link", { name: w.knowledge, exact: true }));
    await page.waitForURL(/\/knowledge/);
    await page.goBack();
    await page.waitForURL(/\/home/);
    await page.waitForTimeout(1_200);
    check(`${at}: nor does going back`, !(await box.count()) && page.url() === `${SITE}/home`, page.url());
    await page.goto(`${SITE}/home?view=mine&new=slides`, { waitUntil: "load" });
    check(`${at}: an address can ask for slides`, await c.shows(box) && (await c.chosen()) === w.slides);
    await page.waitForTimeout(500);
    check(`${at}: and keeps the rest of itself`, page.url() === `${SITE}/home?view=mine`, page.url());
  });

  await step("没登录的旧地址", lang, width, "dept", false, async (c) => {
    const { page, box, w, at, who } = c;
    await page.goto(`${SITE}/pages/new`, { waitUntil: "load" });
    check(`${at}: sign-in comes first`, new URL(page.url()).pathname === "/login", page.url());
    await page.waitForTimeout(600);
    await page.locator("input[name=email]").fill(`${who}@example.com`);
    await page.locator("input[name=password]").fill("test1234");
    await page.locator("main form button[type=submit]").click();
    check(`${at}: then the window opens with free page chosen`, await box.waitFor({ timeout: 15_000 }).then(() => true, () => false) && (await c.chosen()) === w.page, page.url());
    await page.waitForTimeout(500);
    check(`${at}: the address is that of the home page`, page.url() === `${SITE}/home`, page.url());
  });
};
const sizes = ([["zh", 1440], ["en", 1440], ["zh", 390], ["en", 390]] as const).map(([l, wd]) => () => walk(l, wd));
const narrow = (["zh", "en"] as const).map((lang) => () => step("窄手机", lang, 360, "dept", true, async (c) => {
  await c.open();
  if (after) await c.press(c.kind("page"));
  const f = await footer(c);
  check(`${c.at}: the buttons keep the same distance on both sides, uncut`, Math.abs(f.left - f.right) < 1.5 && f.left > 15 && !f.sideways && f.all.every((b: any) => !b.cut), f);
  await c.shot("1打开窗口");
}));
// Firefox one window at a time: presses in several at once were lost or came twice, on main too
if (engine === "firefox") for (const run of [...sizes, ...narrow]) await run(); else { await Promise.all(sizes.map((run) => run())); await Promise.all(narrow.map((run) => run())); }
await browser.close();
console.log(`checks (${side} ${engine}): ran ${ran}, passed ${passed}, broke off ${broke}`);
process.exit(!after || (ran === passed && !broke) ? 0 : 1);
