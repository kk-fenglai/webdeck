// Temporary: two tabs on the same slides in three browsers, and saves in the same instant against a real Postgres.
import { createRequire } from "node:module";
import { asc, desc, eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, deckVersions, members, orgs, users } from "../../apps/web/lib/db/schema";
import { markOf, writeDraft } from "../../apps/web/lib/slides/draft";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const browsers = web("playwright-core");
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000";
const MARKDOWN = "# 第一页\n\n---\n\n## 第二页\n\n---\n\n## 第三页\n";
const VIEWS = [["desktop", 1366, 900], ["phone", 390, 844]] as const;
const ENGINES = ["chromium", "firefox", "webkit"] as const;
const PER_WALK = 29;
let ran = 0, passed = 0;
const report = (name: string, what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${what}`, ok ? "" : String(more).slice(0, 900)); };

/* eslint-disable @typescript-eslint/no-explicit-any */
async function walk(engine: (typeof ENGINES)[number], browser: any, view: (typeof VIEWS)[number]) {
  try { await steps(engine, browser, view); } catch (e) {
    for (const context of browser.contexts()) for (const page of context.pages()) if (page.viewportSize()?.width === view[1]) console.log(`SHOT ${engine}-${view[0]}-broken-${context.pages().indexOf(page)} ${(await page.screenshot({ type: "jpeg", quality: 40 }).catch(() => Buffer.alloc(0))).toString("base64")}`);
    throw e;
  }
}
async function steps(engine: (typeof ENGINES)[number], browser: any, [view, width, height]: (typeof VIEWS)[number]) {
  const name = `${engine}-${view}`;
  const check = (what: string, ok: boolean, more: unknown = "") => report(name, what, ok, more);
  const [user] = await db.insert(users).values({ email: `${name}@example.com`, name: "甲", lang: "zh" }).returning();
  const [other] = await db.insert(users).values({ email: `${name}-2@example.com`, name: "乙", lang: "zh" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: name }).returning();
  await db.insert(members).values([{ orgId: org.id, userId: user.id, role: "admin" }, { orgId: org.id, userId: other.id, role: "admin" }]);
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: user.id, kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: MARKDOWN }).returning();
  const row = async () => (await db.select().from(decks).where(eq(decks.id, deck.id)))[0];
  const saved = async () => (await row()).markdown;
  const versions = () => db.select().from(deckVersions).where(eq(deckVersions.deckId, deck.id)).orderBy(desc(deckVersions.version));
  /** What someone else saved, without this browser hearing of it. */
  const elsewhere = async (change: (s: string) => string) => { const m = change(await saved()); await db.update(decks).set({ markdown: m, updatedAt: new Date() }).where(eq(decks.id, deck.id)); return m; };
  const until = async (ok: () => Promise<boolean> | boolean, ms = 12_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

  const session = await encode({ token: { sub: user.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addCookies([{ name: "authjs.session-token", value: session, url: SITE }, { name: "lang", value: "zh", url: SITE }]);
  const tab = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    page.on("dialog", (d: any) => void d.accept().catch(() => {}));
    await page.goto(`${SITE}/slides/${deck.id}?tab=text`, { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => {});
    return page;
  };
  const drawer = async (page: any, which: "工具" | "页面") => { if (view === "phone") await page.getByRole("button", { name: which, exact: true }).first().click(); };
  const close = async (page: any) => { if (view === "phone") await page.keyboard.press("Escape"); };
  const box = (page: any) => page.locator('textarea[aria-label^="第 "]');
  const pick = async (page: any, n: number) => { await drawer(page, "页面"); await page.locator("nav[aria-label=页面] button").nth(n - 1).click(); };
  const write = async (page: any, text: string) => { await drawer(page, "工具"); await box(page).fill(text); await close(page); };
  const textIn = (page: any) => box(page).inputValue() as Promise<string>;
  const seen = (page: any, text: string | RegExp) => page.getByText(text).first().isVisible() as Promise<boolean>;
  const press = (page: any, label: string) => page.getByRole("button", { name: label, exact: true }).first().click();
  const shot = async (page: any, what: string) => {
    const png: Buffer = await page.screenshot({ type: "jpeg", quality: 40 });
    if (engine === "chromium" || what === "conflict") console.log(`SHOT ${name}-${what} ${png.toString("base64")}`);
  };
  const wide = (page: any) => page.evaluate("document.documentElement.scrollWidth - innerWidth") as Promise<number>;
  const saves = "**/*";
  const cut = (page: any) => page.route(saves, (r: any) => (r.request().headers()["next-action"] ? r.abort() : r.continue()));

  // 1. Two tabs, different slides
  const a = await tab(), b = await tab();
  await write(a, "# 第一页（甲改的）");
  check("the first tab's text is saved", await until(async () => (await saved()).includes("（甲改的）")), await saved());
  await pick(b, 3);
  await write(b, "## 第三页（乙改的）");
  check("the second tab's text goes in beside it", await until(async () => { const m = await saved(); return m.includes("（甲改的）") && m.includes("（乙改的）"); }), await saved());
  check("nobody is asked", !(await seen(b, "要留哪一份")));
  await pick(b, 1);
  check("the second tab now shows the first one's text", await until(async () => (await textIn(b)).includes("（甲改的）")), await textIn(b));
  await b.locator("header h1").click();
  await b.keyboard.press("Control+z");
  check("undo takes back only what was typed here", await until(async () => { const m = await saved(); return m.includes("（甲改的）") && !m.includes("（乙改的）"); }), await saved());

  // 2. Typing fast
  await pick(b, 2);
  await drawer(b, "工具");
  await box(b).click();
  await box(b).press("Control+End");
  const LONG = "abcdefghij klmnopqrst uvwxyz 0123456789 the end";
  await box(b).pressSequentially(LONG, { delay: 60 });
  check("typing past several saves stays in the box", (await textIn(b)).endsWith(LONG), await textIn(b));
  await close(b);
  check("and all of it is saved, without a question", await until(async () => (await saved()).includes(LONG)) && !(await seen(b, "要留哪一份")), await saved());

  // 3. The same slide
  await pick(b, 1);
  let theirs = await elsewhere((s) => s.replace("（甲改的）", "（别处一）"));
  await write(b, "# 第一页（我的一）");
  check("the same slide changed twice asks which one stays", await until(() => seen(b, "第 1 页两边都改了")));
  check("nothing was replaced", (await saved()) === theirs, await saved());
  check("the note fits the screen", (await wide(b)) <= 0, await wide(b));
  await shot(b, "conflict");
  await b.reload({ waitUntil: "load" });
  check("after a reload the text and the question are back", await until(async () => (await seen(b, "第 1 页两边都改了")) && (await textIn(b)).includes("（我的一）")), await textIn(b));
  await write(b, "# 第一页（我的一）再写一句");
  await b.reload({ waitUntil: "load" });
  check("text typed before choosing is kept too", await until(async () => (await textIn(b)).includes("再写一句")), await textIn(b));
  await until(() => seen(b, "第 1 页两边都改了"));
  await press(b, "用我的");
  check("mine: it is saved", await until(async () => (await saved()).includes("再写一句")), await saved());
  let [kept] = await versions();
  check("mine: the other text is a version", kept?.note === "kept:theirs" && kept.markdown === theirs, JSON.stringify(kept));
  check("the note is gone", await until(async () => !(await seen(b, "要留哪一份"))));
  theirs = await elsewhere((s) => s.replace("（我的一）再写一句", "（别处二）"));
  await write(b, "# 第一页（我的二）");
  await until(() => seen(b, "第 1 页两边都改了"));
  await press(b, "用最新的");
  check("theirs: the box shows it", await until(async () => (await textIn(b)).includes("（别处二）")), await textIn(b));
  [kept] = await versions();
  check("theirs: my text is a version, the draft stays", kept?.note === "kept:mine" && kept.markdown.includes("（我的二）") && (await saved()) === theirs, JSON.stringify(kept));

  // 4. Back
  await b.locator('header a[href="/home"]').click();
  await b.waitForURL(/\/home/);
  await elsewhere((s) => s.replace("（别处二）", "（离开时改的）"));
  await b.goBack();
  await b.waitForURL(/\/slides\//);
  check("going back shows the latest text", await until(async () => (await textIn(b)).includes("（离开时改的）")), await textIn(b));
  await cut(b);
  await write(b, "# 第一页（没存上）");
  await b.locator('header a[href="/home"]').click();
  await b.waitForURL(/\/home/);
  await b.goBack();
  await b.waitForURL(/\/slides\//);
  check("text that was not saved is there after going back", await until(async () => (await textIn(b)).includes("（没存上）")), await textIn(b));

  // 5. Saving fails
  await write(b, "# 第一页（没存上）还有");
  check("a failure is told on this screen", await until(() => seen(b, "刚才的修改没有存上")));
  await shot(b, "failed");
  await press(b, "放映");
  check("presenting stops and says why", await until(() => seen(b, "所以这一步先停下了")));
  check("no window with old slides stays open", await until(() => context.pages().length === 2), context.pages().length);
  const asked: string[] = [];
  b.on("request", (r: any) => { if (/\/(pdf|chat)\b|download=1/.test(r.url())) asked.push(r.url()); });
  for (const item of ["导出 PDF", "下载"]) { await press(b, "更多"); await b.getByRole("menuitem", { name: item }).click(); await b.waitForTimeout(700); }
  check("no PDF or file is made without the text", asked.length === 0, asked);
  await shot(b, "stopped");
  await b.unroute(saves);
  const popup = context.waitForEvent("page", { timeout: 8_000 }).catch(() => null);
  await press(b, "放映");
  const show = await popup;
  check("once it can be saved, presenting goes on with the new text", !!show && await until(async () => (await saved()).includes("（没存上）还有") && /mode=present/.test(show.url())), show?.url());
  await show?.close();

  // 6. Offline
  await context.setOffline(true);
  await write(b, "# 第一页（断网时写的）");
  await b.waitForTimeout(1_800);
  await context.setOffline(false);
  check("text typed offline is saved once the network is back", await until(async () => (await saved()).includes("（断网时写的）")), await saved());

  // 7. The AI writes for someone else
  await db.update(decks).set({ lockedBy: other.id, lockedUntil: new Date(Date.now() + 60_000) }).where(eq(decks.id, deck.id));
  await write(b, "# 第一页（AI 写时打的）").catch(() => {});
  check("while the AI writes the text waits and says so", await until(() => seen(b, "你刚才的修改还没有保存")) && !(await saved()).includes("（AI 写时打的）"));
  await shot(b, "busy");
  await elsewhere((s) => s.replace("## 第三页", "## 第三页（AI 写的）"));
  await db.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, deck.id));
  check("when it is done both are there", await until(async () => { const m = await saved(); return m.includes("（AI 写时打的）") && m.includes("（AI 写的）"); }, 20_000), await saved());

  // 8. A turn of one's own, then typing on
  await b.goto(`${SITE}/slides/${deck.id}`, { waitUntil: "load" });
  await b.waitForLoadState("networkidle").catch(() => {});
  await drawer(b, "工具");
  await b.locator('textarea[aria-label^="说一句话"]').fill("全部重写");
  await b.getByRole("button", { name: "发送" }).click();
  check("an AI turn replaces the slides", await until(async () => (await saved()).includes("第三季度经营汇报") && !(await row()).lockedBy, 30_000), await saved());
  await b.waitForTimeout(1_500);
  await b.getByRole("button", { name: "高级", exact: true }).click();
  await box(b).fill("# 接着写的");
  check("and typing after it is saved without a question", await until(async () => (await saved()).includes("接着写的")) && !(await seen(b, "要留哪一份")), await saved());
  await context.close();
}

// Saves in the same instant: every connection of the pool sends its own.
{
  const [user] = await db.insert(users).values({ email: "instant@example.com" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "instant" }).returning();
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: user.id, kind: "slides", title: "同时", lang: "zh-CN", theme: "vault", markdown: "# 0" }).returning();
  let one = 0, right = 0, now = "# 0";
  for (let round = 1; round <= 100; round++) {
    const base = markOf(now);
    const texts = Array.from({ length: 5 }, (_, i) => `# ${round}-${i}`);
    const wrote = await Promise.all(texts.map((markdown) => writeDraft(db, deck.id, base, { markdown }, { unlessHeld: true })));
    if (wrote.filter(Boolean).length === 1) one++;
    now = (await db.select({ m: decks.markdown }).from(decks).where(eq(decks.id, deck.id)).orderBy(asc(decks.id)))[0].m;
    if (now === texts[wrote.indexOf(true)]) right++;
  }
  report("postgres", "of 5 saves in the same instant one is accepted, 100 times", one === 100, one);
  report("postgres", "and it is the one that is there", right === 100, right);
}

for (const engine of ENGINES) {
  const browser = await browsers[engine].launch();
  const results = await Promise.allSettled(VIEWS.map((v) => walk(engine, browser, v)));
  for (const r of results) if (r.status === "rejected") console.log(`FAIL ${engine}`, String(r.reason?.stack ?? r.reason).slice(0, 900));
  await browser.close();
}
const expected = ENGINES.length * VIEWS.length * PER_WALK + 2;
console.log(`checks: expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(passed === expected ? 0 : 1);
