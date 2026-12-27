// Temporary: what a click in the knowledge base and on the departments page takes away, in a real browser against a
// production build of main (SIDE=before) or of the branch.   walk.mts chromium | firefox | webkit
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { departments, knowledgeFiles, productCards } from "../../apps/web/lib/db/schema";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", engine = process.argv[2], after = process.env.SIDE !== "before", early = process.env.SIDE === "early";
let ran = 0, passed = 0, broke = 0;
/** `old`: what main does, which this run confirms on main. */
const check = (what: string, got: unknown, want: unknown, old: unknown = want) => {
  ran++;
  const should = JSON.stringify(after ? want : old), ok = JSON.stringify(got) === should;
  if (ok) passed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${engine}: ${what}${ok ? ` = ${should}` : `: ${JSON.stringify(got)}, not ${should}`}`.slice(0, 600));
};
/** A rule that is new on the branch: nothing is compared on main. */
const rule = (what: string, got: unknown, want: unknown) => { if (after) check(what, got, want); };
type Lang = "zh" | "en";
const W = {
  zh: { del: "删除", delCard: "删除卡片", save: "保存", all: "全部标为已审核", refused: "没有权限", dept: "新部门名称", cadence: "周期", add: "添加部门", invalid: "内容无效", upload: "上传并抽取", again: "重新抽取", ask: "有 1 张缺价格、起订量或交期。确定全部通过？" },
  en: { del: "Delete", delCard: "Delete card", save: "Save", all: "Approve all", refused: "You don't have permission", dept: "New department name", cadence: "Cadence", add: "Add department", invalid: "This content can't be saved", upload: "Upload and extract", again: "Re-extract", ask: "Cards without a price, an MOQ or a lead time: 1. Approve them all?" },
} as const;
const browser = await web("playwright-core")[engine].launch();

for (const lang of ["zh", "en"] as const) await Promise.all([1440, 390].map(async (width) => {
  const w = W[lang], k = `${engine}-${width}-${lang}`, id = (s: string) => `${s}-${k}`, at = `${width} ${lang}`, phone = width < 700;
  const ofOrg = async () => (await db.select().from(productCards)).filter((c) => c.orgId === id("org"));
  const files = async () => (await db.select().from(knowledgeFiles)).filter((f) => f.orgId === id("org")).map((f) => f.id);
  const as = async (who: string, name: string, run: (page: any, shot: (n: string) => Promise<void>, asked: string[]) => Promise<void>) => {
    const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, colorScheme: "light", locale: lang === "zh" ? "zh-CN" : "en-US", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
    const session = await encode({ token: { sub: id(who) }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
    await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], [COOKIE, session]].map(([n, value]) => ({ name: n, value, url: SITE })));
    const page = await context.newPage(), asked: string[] = [];
    page.setDefaultTimeout(10_000);
    page.on("dialog", (d: any) => { asked.push(d.message()); return d.accept(); });
    const shot = async (n: string) => {
      if (engine !== "chromium") return;
      await page.waitForTimeout(400);
      const data: Buffer = await page.screenshot({ type: "jpeg", quality: 60 });
      appendFileSync(`/tmp/shots-${engine}.txt`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${after ? "改后" : "改前"}-${phone ? "手机" : "电脑"}-${lang === "zh" ? "中文" : "英文"}-${n} ${i} ${d}\n`).join(""));
    };
    try { await run(page, shot, asked); } catch (e) { broke++; console.log(`FAIL ${engine}: ${at}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 700)); await shot(`断在-${name}`).catch(() => {}); }
    await context.close();
  };
  const go = async (page: any, path: string) => { const to = () => page.goto(SITE + path, { waitUntil: "load" }); await to().catch(async (e: any) => { if (!/interrupted|ABORTED|detached/.test(String(e))) throw e; await page.waitForTimeout(500); await to(); }); await page.locator("h1").waitFor(); };
  const deletes = (page: any) => page.getByRole("button", { name: w.del, exact: true });
  const openCard = async (page: any, model: string) => {
    const card = page.locator("li", { has: page.locator("summary", { hasText: model }) });
    await card.locator("summary").click({ position: { x: 8, y: 8 } });
    await card.getByRole("button", { name: w.save, exact: true }).waitFor();
    return card;
  };
  const settled = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 40 && !await ok(); i++) await new Promise((r) => setTimeout(r, 150)); };
  const sideways = (page: any) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);

  await as("admin", "太早填", async (page) => {
    // the page is there and its scripts are not yet
    await page.route("**/_next/static/**/*.js", async (r: any) => { await new Promise((ok) => setTimeout(ok, 2500)); await r.continue(); });
    await page.goto(`${SITE}/settings/departments`, { waitUntil: "commit" });
    const name = page.getByLabel(w.dept), form = page.locator("form", { has: name });
    await name.waitFor();
    const waits = await name.isDisabled();
    if (!waits) await name.fill("外贸部");
    await form.locator("button:enabled").waitFor({ timeout: 30_000 });
    if (waits) await name.fill("外贸部");
    await form.getByLabel(w.cadence).selectOption("monthly");
    ran++;
    const got = [waits, await name.inputValue()], ok = JSON.stringify(got) === JSON.stringify(early ? [false, ""] : [true, "外贸部"]);
    if (ok) passed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${engine}: ${at}: a name typed as early as it can be, then the cadence chosen: ${JSON.stringify(got)}`);
  });
  if (early) return;

  await as("colleague", "同事", async (page, shot) => {
    await go(page, "/knowledge");
    rule(`${at}: colleague, files: delete buttons`, await deletes(page).count(), 0);
    await shot("1-同事-资料");
    await go(page, "/knowledge?tab=cards");
    const card = await openCard(page, "K-200");
    rule(`${at}: colleague, a card: delete button`, await card.getByRole("button", { name: w.delCard, exact: true }).count(), 0);
    await card.getByRole("button", { name: w.save, exact: true }).scrollIntoViewIfNeeded();
    await shot("2-同事-卡片");
    if (!after) return;
    // sends the request of someone who may not: the page was drawn while the file was theirs
    await db.insert(knowledgeFiles).values({ id: id("throw"), orgId: id("org"), name: "同事硬删的资料.csv", kind: "csv", status: "ready", uploadedBy: id("colleague") });
    await go(page, "/knowledge");
    const row = page.locator("li", { hasText: "同事硬删的资料.csv" });
    await db.update(knowledgeFiles).set({ uploadedBy: id("uploader") }).where(eq(knowledgeFiles.id, id("throw")));
    await Promise.all([page.waitForResponse((r: any) => r.request().method() === "POST"), row.getByRole("button", { name: w.del, exact: true }).click()]);
    await page.getByText(w.refused).first().waitFor();
    check(`${at}: colleague, a forced request: the file is left`, (await files()).includes(id("throw")), true);
    check(`${at}: colleague, a forced request: still on the knowledge base`, [new URL(page.url()).pathname, await page.locator("h1").count()], ["/knowledge", 1]);
    await page.evaluate(() => scrollTo(0, 0));
    await shot("3-同事-硬发请求");
    await db.delete(knowledgeFiles).where(eq(knowledgeFiles.id, id("throw")));
  });

  await as("uploader", "上传人", async (page, shot) => {
    await go(page, "/knowledge");
    rule(`${at}: uploader, files: delete buttons`, await deletes(page).count(), 1);
    await shot("4-上传人-资料");
    await go(page, "/knowledge?tab=cards");
    const own = await openCard(page, "K-300");
    await own.getByRole("button", { name: w.delCard, exact: true }).click();
    await own.waitFor({ state: "detached" });
    check(`${at}: uploader deleted a card of their file`, (await ofOrg()).some((c) => c.id === id("c2")), false);
    const hand = await openCard(page, "H-1");
    rule(`${at}: uploader, a card entered by hand: delete button`, await hand.getByRole("button", { name: w.delCard, exact: true }).count(), 0);
  });

  await as("admin", "管理员", async (page, shot, asked) => {
    await go(page, "/knowledge");
    check(`${at}: admin, files: delete buttons`, await deletes(page).count(), 2);
    await shot("5-管理员-资料");
    await go(page, "/knowledge?tab=cards");
    const card = await openCard(page, "H-1");
    const save = card.getByRole("button", { name: w.save, exact: true }), del = card.getByRole("button", { name: w.delCard, exact: true });
    await save.scrollIntoViewIfNeeded();
    const [s, d] = [await save.boundingBox(), await del.boundingBox()];
    const apart = Math.round(Math.max(d.x - s.x - s.width, s.x - d.x - d.width));
    console.log(`note ${engine}: ${at}: ${apart}px between saving and deleting`);
    check(`${at}: saving and deleting are apart`, [apart > 80, Math.abs(d.y - s.y) < 2], [true, true], [false, true]);
    check(`${at}: the page does not scroll sideways`, await sideways(page), false);
    await shot("6-管理员-保存和删除");

    await go(page, "/knowledge?tab=cards");
    const all = page.getByRole("button", { name: new RegExp(`^${w.all}`) });
    check(`${at}: the approve button`, await all.innerText(), `${w.all} (2)`, w.all);
    await shot("7-管理员-全部标为已审核");
    await db.insert(productCards).values({ id: id("late"), orgId: id("org"), model: "LATE-1", name: "后来的卡片" });
    await all.click();
    await settled(async () => (await ofOrg()).find((c) => c.id === id("c1"))!.approved);
    check(`${at}: what it asked`, asked, [w.ask], []);
    check(`${at}: pending afterwards`, (await ofOrg()).filter((c) => !c.approved).map((c) => c.model), ["LATE-1"], []);
    await db.delete(productCards).where(eq(productCards.id, id("late")));
    await db.update(productCards).set({ approved: false }).where(eq(productCards.id, id("c1")));
    asked.length = 0;
    await go(page, "/knowledge");
    await page.locator("li", { hasText: "李华的报价单.csv" }).getByRole("button", { name: new RegExp(`^${w.all}`) }).click();
    await settled(async () => (await ofOrg()).find((c) => c.id === id("c1"))!.approved);
    check(`${at}: complete cards are approved at once`, [asked, (await ofOrg()).find((c) => c.id === id("c1"))!.approved], [[], true]);
  });

  await as("admin", "部门", async (page, shot) => {
    await go(page, "/settings/departments");
    const name = page.getByLabel(w.dept), form = page.locator("form", { has: name }), rows = async () => (await db.select().from(departments)).filter((d) => d.orgId === id("org")).map((d) => [d.name, d.cadence]);
    await name.fill("   ");
    await form.getByLabel(w.cadence).selectOption("monthly");
    await form.getByRole("button", { name: w.add }).click();
    if (!after) {
      await name.waitFor({ state: "detached" });
      check(`${at}: a blank department name: the form is still there`, await name.count(), 1, 0);
      await shot("8-部门名只填空格");
      return;
    }
    await form.getByText(w.invalid).waitFor();
    check(`${at}: a blank department name: what was filled in`, [await name.inputValue(), await form.getByLabel(w.cadence).inputValue(), await rows()], ["   ", "monthly", []]);
    check(`${at}: departments: no scrolling sideways`, await sideways(page), false);
    await shot("8-部门名只填空格");
    await name.fill("外贸部");
    await form.getByRole("button", { name: w.add }).click();
    await page.locator("article").waitFor();
    check(`${at}: a named department is added and the form is empty again`, [await rows(), await name.inputValue()], [[["外贸部", "monthly"]], ""]);
    await shot("9-部门加好了");
  });

  await as("admin", "重复型号", async (page, shot) => {
    const mine = async () => { const f = (await db.select().from(knowledgeFiles)).find((x) => x.orgId === id("org") && x.name === "重复型号.xlsx"); return f?.status === "ready" ? (await ofOrg()).filter((c) => c.fileId === f.id).map((c) => `${c.priceRange?.value} / ${c.moq?.value} / ${c.leadTime?.value}`).sort() : null; };
    const want = ["10 (单价(USD)) / 1000 / 20 天", "12 (单价(USD)) / 100 / 20 天", "15 (单价(USD)) / 100 / 35 天"], old = [want[1]];
    await go(page, "/knowledge");
    await page.locator('input[type="file"]').first().setInputFiles("/tmp/重复型号.xlsx");
    await page.getByRole("button", { name: w.upload, exact: true }).click();
    await settled(async () => !!await mine());
    check(`${at}: a sheet that repeats a model`, await mine(), want, old);
    for (const time of ["second", "third"]) {
      await go(page, "/knowledge");
      const before = (await db.select().from(knowledgeFiles)).find((x) => x.orgId === id("org") && x.name === "重复型号.xlsx")!.updatedAt.getTime();
      await page.locator("li", { hasText: "重复型号.xlsx" }).getByRole("button", { name: w.again, exact: true }).click();
      await settled(async () => { const f = (await db.select().from(knowledgeFiles)).find((x) => x.orgId === id("org") && x.name === "重复型号.xlsx")!; return f.updatedAt.getTime() > before && f.status === "ready"; });
      check(`${at}: extracted a ${time} time`, await mine(), want, old);
    }
    await go(page, "/knowledge?tab=cards");
    await shot("10-重复型号-卡片");
  });
}));
await browser.close();
console.log(`checks (${engine}): ran ${ran}, passed ${passed}, broke off ${broke}`);
process.exit(ran === passed && !broke ? 0 : 1);
