// Temporary: whose project a card shows, in a real browser against a production build.   walk.mts chromium | firefox | webkit
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", engine = process.argv[2];
let ran = 0, passed = 0, broke = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${engine}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
type Lang = "zh" | "en";
const LONG_NAME = "一位名字特别特别长的同事 Bartholomew Montgomery-Featherstonehaugh", LONG_DEPARTMENT = "华东与华南区域重点客户市场拓展及渠道合作伙伴联合运营管理中心（含售后服务与技术支持）";
const W = {
  zh: { user: "分享给你", role: "业务员都能看", org: "全公司可看", admin: "你是管理员，所以能看到", left: "赵离（已离开）", ghost: "已离开的同事", tabs: ["最近", "我的工程", "分享给我的"], heads: ["今天要做什么？", "我的工程", "分享给我的"], empty: ["还没有工程。在上面说一句要做什么。", "你还没有自己的工程。在上面说一句要做什么。", "还没有人分享工程给你。"], none: "没有符合条件的工程。", file: "中文" },
  en: { user: "Shared with you", role: "All sales reps can see it", org: "Everyone in the company can see it", admin: "You can see it as an admin", left: "赵离 (left)", ghost: "A former colleague", tabs: ["Recent", "My projects", "Shared with me"], heads: ["What are we making today?", "My projects", "Shared with me"], empty: ["No projects yet. Say what you want to make above.", "You have no projects of your own yet. Say what you want to make above.", "No one has shared a project with you yet."], none: "No projects match these filters.", file: "英文" },
} as const;
const lines = (who: string, lang: Lang): Record<string, string | null> => {
  const w = W[lang], open = { org: `李华 · ${w.org}`, longname: `${LONG_NAME} · ${w.org}`, nameless: `nameless@example.com · ${w.org}`, gone: `${w.left} · ${w.org}`, ghost: `${w.ghost} · ${w.org}` };
  return who === "rep"
    ? { ...open, added: `李华 · ${w.user}`, filed: "李华 · 销售部", role: `李华 · ${w.role}`, own: null, longdept: `李华 · ${LONG_DEPARTMENT}`, longboth: `${LONG_NAME} · ${LONG_DEPARTMENT}` }
    : { ...open, ...Object.fromEntries(["added", "filed", "role", "secret", "longdept"].map((id) => [id, `李华 · ${w.admin}`])), own: `陈晨 · ${w.admin}`, boss: null, longboth: `${LONG_NAME} · ${w.admin}` };
};
const VIEWS = ["/home", "/home?view=mine", "/home?view=shared"];
const browser = await web("playwright-core")[engine].launch();

async function step(name: string, who: string, lang: Lang, width: number, run: (page: any, shot: (n: string, card?: string) => Promise<void>) => Promise<void>) {
  const phone = width < 700;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, colorScheme: "light", locale: lang === "zh" ? "zh-CN" : "en-US", timezoneId: "Asia/Shanghai", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  const session = await encode({ token: { sub: who }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], [COOKIE, session]].map(([n, value]) => ({ name: n, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (e: any) => console.log(`note ${engine}: page error`, String(e).slice(0, 300)));
  const shot = async (n: string, card?: string) => {
    if (engine !== "chromium") return;
    if (card) await page.locator(`a[href="/slides/${card}"]`).scrollIntoViewIfNeeded(); else await page.evaluate(() => document.querySelector("main")?.scrollTo(0, 0));
    await page.waitForTimeout(800);
    const data: Buffer = await page.screenshot({ type: "jpeg", quality: 70 });
    appendFileSync(`/tmp/shots-${engine}.txt`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${phone ? `手机${width === 320 ? "320宽" : ""}` : "电脑"}-${W[lang].file}-${who === "admin" ? "管理员" : who === "rep" ? "普通成员" : "新人"}-${n} ${i} ${d}\n`).join(""));
  };
  try { await run(page, shot); } catch (e) { broke++; console.log(`FAIL ${engine}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 700)); await shot("断在这里").catch(() => {}); }
  await context.close();
}
const go = async (page: any, path: string) => { const r = await page.goto(SITE + path, { waitUntil: "load" }); await page.locator("h1").waitFor(); return r.text() as Promise<string>; };
const cards = (page: any) => page.evaluate(() => [...document.querySelectorAll('a[href^="/slides/"]')].map((a) => {
  const line = a.querySelector("div[title]") as HTMLElement | null, box = a.getBoundingClientRect(), l = line?.getBoundingClientRect();
  return { id: a.getAttribute("href")!.slice(8), second: (a.children[2] as HTMLElement).textContent, secondCut: a.children[2].scrollWidth > a.children[2].clientWidth, line: line?.textContent ?? null, count: a.children.length,
    rows: l ? Math.round(l.height / parseFloat(getComputedStyle(line!).lineHeight)) : 0, cut: line ? line.scrollHeight > line.clientHeight + 1 : false,
    why: (() => { if (!line) return true; const text = line.lastChild as Text, at = document.createRange(); at.setStart(text, 0); at.setEnd(text, Math.min(4, text.length)); const r = at.getBoundingClientRect(); return r.width > 0 && r.bottom <= l!.bottom + 1 && r.right <= l!.right + 1; })(), inside: !l || (l.right <= box.right + 0.5 && l.bottom <= box.bottom + 0.5) };
}));

for (const lang of ["zh", "en"] as const) await Promise.all([1440, 390, 320].map(async (width) => {
  const w = W[lang];
  for (const who of ["rep", "admin"]) await step(`${who}, ${width}, ${lang}`, who, lang, width, async (page, shot) => {
    const at = `${width}, ${lang}, ${who}`, want = lines(who, lang), own = who === "rep" ? "own" : "boss";
    for (const [i, path] of VIEWS.entries()) {
      const sent = await go(page, path), got = await cards(page);
      const ids = Object.keys(want).filter((id) => (i === 0 ? true : i === 1 ? id === own : id !== own)).sort();
      check(`${at}, ${w.tabs[i]}: the projects are the ones expected`, JSON.stringify(got.map((c: any) => c.id).sort()) === JSON.stringify(ids), got.map((c: any) => c.id));
      for (const c of got) check(`${at}, ${w.tabs[i]}: ${c.id} says ${want[c.id]}`, c.line === want[c.id] && c.count === (want[c.id] === null ? 3 : 4) && c.inside && c.why, c);
      const cut = got.filter((c: any) => c.cut || c.rows > 2).map((c: any) => c.id);
      if (cut.length) console.log(`note ${engine}: ${at}: cut after two lines: ${cut}`);
      check(`${at}, ${w.tabs[i]}: only a line with a very long name or department is cut`, cut.every((id: string) => id.startsWith("long")), cut);
      check(`${at}, ${w.tabs[i]}: titles`, await page.title() === `${w.tabs[i]} · Allpage` && await page.locator("h1").innerText() === w.heads[i], [await page.title(), await page.locator("h1").innerText()]);
      const wide = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("main")].every((m) => m.scrollWidth <= m.clientWidth));
      const before = await wide();
      await page.addStyleTag({ content: "select { max-width: 200px }" });
      check(`${at}, ${w.tabs[i]}: nothing but the department filter is pushed sideways`, await wide());
      if (!before) console.log(`note ${engine}: ${at}: the department filter with a very long name makes the page scroll sideways`);
      await page.evaluate(() => document.head.querySelector("style:last-of-type")?.remove());
      check(`${at}, ${w.tabs[i]}: the page sent has no address of a named or former colleague, and no list of who may see it`, !/(li|long|gone|ghost)@example\.com|principalKind|principalId/.test(sent));
      await shot(`${i + 1}-${["最近", "我的工程", "分享给我的"][i]}`);
      if (i === 0) for (const id of ["filed", "longname", "longboth", "ghost"]) await shot(`4-卡片-${id}`, id);
    }
    await go(page, "/home?view=shared&type=page");
    check(`${at}: a filter that leaves nothing`, await page.getByText(w.none, { exact: true }).isVisible());
    await shot("5-筛选后空");
  });
  await step(`empty, ${width}, ${lang}`, "alone", lang, width, async (page, shot) => {
    for (const [i, path] of VIEWS.entries()) {
      await go(page, path);
      check(`${width}, ${lang}: empty ${w.tabs[i]}`, await page.getByText(w.empty[i], { exact: true }).isVisible() && !(await page.getByText(w.none, { exact: true }).count()));
      await shot(`6-空的-${["最近", "我的工程", "分享给我的"][i]}`);
    }
  });
}));
await browser.close();
console.log(`checks (${engine}): ran ${ran}, passed ${passed}, broke off ${broke}`);
process.exit(ran === passed && !broke ? 0 : 1);
