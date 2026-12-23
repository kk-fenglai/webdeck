// Temporary: the same form open twice in three browsers, and saves in the same instant against a real Postgres. For PR 68.
import { actAs } from "../../apps/web/lib/test-session";
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, deckValues, deckVersions, departments, glossary, members, orgs, productCards, publications, spaceSettings, users } from "../../apps/web/lib/db/schema";
import { hashPassword } from "../../apps/web/lib/crypto";
import { msg, sentence } from "../../apps/web/lib/i18n/errors";
import { updateCard } from "../../apps/web/app/(admin)/knowledge/actions";
import { saveDocDefaults, updateBrand } from "../../apps/web/app/(admin)/settings/actions";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const browsers = web("playwright-core");
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000";
const MARKDOWN = "# 第一页\n\n---\n\n## 第二页\n\n交期 {{v:days}}\n\n---\n\n## 第三页\n";
const VIEWS = [["desktop", 1366, 900], ["phone", 390, 844]] as const;
const ENGINES = ["chromium", "firefox", "webkit"] as const;
const part = process.argv[2]; // one of ENGINES, or "postgres"
const PER_WALK = 67;
/** "before" runs only what types while a save is answered, on the code as it was. */
const before = process.env.CODE === "before";
let ran = 0, passed = 0;
const report = (name: string, what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${what}`, ok ? "" : String(more).slice(0, 900)); };

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Screenshots go to a file, which the next step prints in short lines: the log loses what comes after very long ones. */
const keepShot = async (page: any, name: string) => {
  const data = (await page.screenshot({ type: "jpeg", quality: 35 }) as Buffer).toString("base64").match(/.{1,4000}/g)!;
  appendFileSync(process.env.SHOTS!, data.map((d, i) => `SHOT ${name} ${i} ${d}\n`).join(""));
};
async function walk(engine: (typeof ENGINES)[number], browser: any, [view, width, height]: (typeof VIEWS)[number]) {
  const name = `${engine}-${view}`;
  const check = (what: string, ok: boolean, more: unknown = "") => report(name, what, ok, more);
  const [user] = await db.insert(users).values({ email: `${name}@example.com`, name: "甲", lang: "zh" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: name }).returning();
  await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" });
  const only = async <T,>(rows: Promise<T[]>) => (await rows)[0];
  const until = async (ok: () => Promise<boolean> | boolean, ms = 12_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

  const context = await browser.newContext({ viewport: { width, height } });
  const session = await encode({ token: { sub: user.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  await context.addCookies([{ name: "authjs.session-token", value: session, url: SITE }, { name: "lang", value: "zh", url: SITE }]);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("dialog", (d: any) => void d.accept().catch(() => {}));
  const open = async (path: string) => {
    await page.waitForLoadState("networkidle").catch(() => {});
    // a refresh this cuts off makes Next load the page it was on once more
    await page.goto(SITE + path, { waitUntil: "load" }).catch(async () => { await page.waitForTimeout(1_000); await page.goto(SITE + path, { waitUntil: "load" }); }); await page.waitForLoadState("networkidle").catch(() => {}); };
  /** The form that has the field `field`. */
  const formOf = (field: string) => page.locator("form").filter({ has: page.locator(`[name="${field}"]`) }).first();
  const field = (n: string) => page.locator(`[name="${n}"]`).first();
  const seen = (text: string | RegExp) => page.getByText(text).first().isVisible() as Promise<boolean>;
  const press = (label: string, within: any = page) => within.getByRole("button", { name: label, exact: true }).first().click();
  const clashes = (what: string) => until(() => seen(what));
  const wide = () => page.evaluate("document.documentElement.scrollWidth - innerWidth") as Promise<number>;
  /** Whether a button is on the screen now, without scrolling to it as a click would. */
  const onScreen = (label: string) => page.getByRole("button", { name: label, exact: true }).first().evaluate((el: any) => { const r = el.getBoundingClientRect(); const at = el.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return el === at || el.contains(at); }) as Promise<boolean>;
  const shot = async (what: string) => {
    if (engine !== "chromium") return;
    await keepShot(page, `${name}-${what}`);
  };

  const specs = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`参数${i + 1}`, { value: "1" }]));
  const [{ id: cardId }] = await db.insert(productCards).values({ orgId: org.id, model: "VB-500", name: "保温杯", moq: { value: "500" }, specs }).returning();
  const card = () => only(db.select().from(productCards).where(eq(productCards.id, cardId)));
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: user.id, kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: MARKDOWN }).returning();
  await db.insert(deckValues).values({ deckId: deck.id, key: "days", data: { key: "days", label: "交期", value: 30, unit: "天", source: null, edited: null } });
  const company = () => only(db.select().from(orgs).where(eq(orgs.id, org.id)));
  const row = () => only(db.select().from(decks).where(eq(decks.id, deck.id)));
  const elsewhere = async (change: (s: string) => string) => db.update(decks).set({ markdown: change((await row()).markdown), updatedAt: new Date() }).where(eq(decks.id, deck.id));
  const drawer = async (which: string) => { if (view === "phone") await page.getByRole("button", { name: which, exact: true }).first().click(); };
  const close = async () => { if (view === "phone") await page.keyboard.press("Escape"); };
  const box = page.locator('textarea[aria-label^="第 "], textarea[aria-label^="Slide "]');
  const write = async (text: string, tools = "工具") => { await drawer(tools); await box.fill(text); await close(); };
  const posts = "**/slides/**";
  const cut = () => page.route(posts, (r: any) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  /** One part of the walk; a part that breaks off does not hide what the others show. */
  const part = async (title: string, run: () => Promise<void>, typing = false) => {
    if (before && !typing) return;
    await page.unrouteAll({ behavior: "ignoreErrors" });
    try { await run(); } catch (e) {
      console.log(`FAIL ${name}: ${title} broke off`, String((e as Error).stack ?? e).slice(0, 900));
      await keepShot(page, `${name}-broke-${title.replace(/\W+/g, "-")}`);
    }
  };

  await part("A product card with 25 specs", async () => {
    await open("/knowledge?tab=cards");
    await page.evaluate("document.querySelectorAll('details').forEach((d) => { d.open = true; })");
    check("card: all 25 specs are in the form", (await page.locator('input[aria-label^="参数"][placeholder="值"]').count()) === 25);
    await db.update(productCards).set({ approved: true, moq: { value: "800" } }).where(eq(productCards.id, cardId));
    await field("leadTime").fill("35 天");
    await field("moq").fill("900");
    await press("保存", formOf("moq"));
    check("card: the field both changed is named, with both values", await clashes("「MOQ」：别处改成了「800」，你填的是「900」。"));
    check("card: nothing is written, not even the other field", (await card()).leadTime === null && (await card()).moq?.value === "800", JSON.stringify(await card()));
    check("card: what was typed is still there", (await field("moq").inputValue()) === "900" && (await field("leadTime").inputValue()) === "35 天");
    check("card: the question fits the screen", (await wide()) <= 0, await wide());
    await page.getByRole("button", { name: "用我的", exact: true }).first().scrollIntoViewIfNeeded();
    await shot("card");
    await press("用我的");
    check("card: use mine saves both of my fields", await until(async () => (await card()).moq?.value === "900" && (await card()).leadTime?.value === "35 天"), JSON.stringify(await card()));
    check("card: the approval given meanwhile stays, and so do 25 specs", (await card()).approved && Object.keys((await card()).specs).length === 25);
    check("card: it says saved", await clashes("已保存。"));
    await db.update(productCards).set({ moq: { value: "700" } }).where(eq(productCards.id, cardId));
    await field("moq").fill("950");
    await press("保存", formOf("moq"));
    await clashes("你填的是「950」");
    await press("用最新的");
    check("card: use the latest shows it and keeps it", await until(async () => (await field("moq").inputValue()) === "700") && (await card()).moq?.value === "700", await field("moq").inputValue());
    check("card: with only the latest left it says saved", await clashes("已保存。"));
    await page.locator('input[aria-label="参数24"]').fill("2");
    await page.locator('input[placeholder="参数名"]').last().fill("重量");
    await page.locator('input[aria-label="重量"]').fill("300 g");
    await press("保存", formOf("moq"));
    check("card: the 24th spec and a new one are saved", await until(async () => { const s = (await card()).specs; return s.参数24?.value === "2" && s.重量?.value === "300 g" && Object.keys(s).length === 26; }), JSON.stringify((await card()).specs));
  });

  await part("Typing while a save is answered", async () => {
    const lost: string[] = [];
    await open("/knowledge?tab=cards");
    await page.evaluate("document.querySelectorAll('details').forEach((d) => { d.open = true; })");
    const names = page.locator('input[placeholder="参数名"]');
    for (let i = 0; i < 12; i++) {
      await field("moq").fill(`${2000 + i}`);
      await press("保存", formOf("moq"));
      await page.waitForTimeout(i * 12);
      const typed = i % 2 ? `size-${i}` : `尺寸${i}`;
      const at = (await names.count()) - 1;
      if (i % 3) await names.nth(at).fill(typed); else { await names.nth(at).click(); await page.keyboard.type(typed, { delay: 15 }); }
      await until(async () => (await card()).moq?.value === `${2000 + i}`);
      await page.waitForTimeout(400);
      const all = await names.evaluateAll((els: any[]) => els.map((e) => e.value));
      if (!all.includes(typed)) lost.push(`${typed} (${i % 3 ? "fill" : "keys"}): ${all.slice(24).join("|")}`);
    }
    check("typing in a form while its save is answered is never lost, 12 times", lost.length === 0, lost.join("; "));
  });

  await part("A term that is there already", async () => {
    await db.insert(glossary).values({ orgId: org.id, term: "板材", translations: { en: "panel", de: "Platte" } });
    const term = () => only(db.select().from(glossary).where(eq(glossary.orgId, org.id)));
    await open("/knowledge?tab=glossary");
    const add = async (en: string) => { await field("term").fill("板材"); await field("t_en").fill(en); await press("保存", formOf("term")); };
    await add("board");
    check("term: what it is now is shown first", await clashes(/原来的译法：.*en: panel/));
    check("term: nothing is replaced yet, and my word is still there", (await term()).translations.en === "panel" && (await field("t_en").inputValue()) === "board");
    check("term: the choices are on the screen", await until(() => onScreen("用我填的"), 2_000));
    await shot("term");
    await press("用我填的");
    check("term: mine replaces only the language I filled in", await until(async () => (await term()).translations.en === "board") && (await term()).translations.de === "Platte", JSON.stringify(await term()));
    await until(async () => (await field("term").inputValue()) === "");
    await add("plank");
    await clashes(/原来的译法：.*en: board/);
    await press("保留原来的");
    check("term: keeping theirs changes nothing and empties the form", await until(async () => (await field("term").inputValue()) === "") && (await term()).translations.en === "board");
  });

  await part("Company and brand", async () => {
    await open("/settings");
    await db.update(orgs).set({ brand: { companyName: "Kaiyue Ltd", website: "https://kaiyue.example" } }).where(eq(orgs.id, org.id));
    await field("companyName").fill("Kaiyue GmbH");
    await press("保存", formOf("companyName"));
    check("brand: the same field asks", await clashes("别处改成了「Kaiyue Ltd」，你填的是「Kaiyue GmbH」"));
    check("brand: the question fits the screen", (await wide()) <= 0, await wide());
    await press("用我的");
    check("brand: mine is saved and the website stays", await until(async () => (await company()).brand.companyName === "Kaiyue GmbH") && (await company()).brand.website === "https://kaiyue.example", JSON.stringify((await company()).brand));
  });

  await part("A department, its security, and the defaults of the company", async () => {
    const [{ id: departmentId }] = await db.insert(departments).values({ orgId: org.id, name: "销售部" }).returning();
    const department = () => only(db.select().from(departments).where(eq(departments.id, departmentId)));
    const security = () => only(db.select().from(spaceSettings).where(eq(spaceSettings.departmentId, departmentId)));
    await open("/settings/departments");
    const own = page.locator("article").first();
    await db.update(departments).set({ name: "海外销售部" }).where(eq(departments.id, departmentId));
    await own.locator('input[name="name"]').fill("国内销售部");
    await press("保存", own);
    check("department: the same field asks", await clashes("「部门名称」：别处改成了「海外销售部」，你填的是「国内销售部」。"));
    check("department: the question fits the screen", (await wide()) <= 0, await wide());
    await shot("department");
    await press("用最新的", own);
    check("department: use the latest shows it", await until(async () => (await own.locator('input[name="name"]').inputValue()) === "海外销售部") && (await department()).name === "海外销售部");
    await db.insert(spaceSettings).values({ departmentId, defaultMemberLevel: "edit", allowExternalShare: true, allowDownload: true, watermark: true });
    await own.locator('select[name="defaultMemberLevel"]').selectOption("manage");
    await own.locator("form").filter({ has: page.locator('[name="defaultMemberLevel"]') }).getByRole("button", { name: "保存", exact: true }).click();
    check("department security: a choice is named in words", await clashes(/「部门成员默认」：别处改成了「可编辑」，你填的是「可管理」。/));
    await press("用我的", own);
    check("department security: mine is saved, the switches set elsewhere stay", await until(async () => (await security())?.defaultMemberLevel === "manage") && (await security()).watermark, JSON.stringify(await security()));
    await db.update(orgs).set({ settings: { ...(await company()).settings, docDefaults: { externalShare: true, addCollaborators: "manage", internalOnly: false, download: "download", watermark: false } } }).where(eq(orgs.id, org.id));
    await field("download").selectOption("edit");
    await press("保存", formOf("addCollaborators"));
    check("company defaults: another field changed elsewhere is kept, nobody is asked", await until(async () => (await company()).settings.docDefaults?.download === "edit") && (await company()).settings.docDefaults?.addCollaborators === "manage", JSON.stringify((await company()).settings));
  });

  await part("Your own profile, open twice", async () => {
    await open("/settings/account");
    await press("编辑");
    await db.update(users).set({ name: "林薇" }).where(eq(users.id, user.id));
    await field("name").fill("林薇薇");
    await press("保存", formOf("name"));
    check("profile: the same field asks", await clashes("「名字」：别处改成了「林薇」，你填的是「林薇薇」。"));
    await press("用我的");
    check("profile: mine is saved", await until(async () => (await only(db.select().from(users).where(eq(users.id, user.id)))).name === "林薇薇"));
  });

  await part("The info dialog of slides", async () => {
    await open(`/slides/${deck.id}?tab=info`);
    await db.update(decks).set({ title: "别处的名字", customerName: "Müller" }).where(eq(decks.id, deck.id));
    await field("title").fill("我的名字");
    await press("保存", formOf("title"));
    check("info: the same field asks", await clashes("「标题」：别处改成了「别处的名字」，你填的是「我的名字」。"));
    check("info: the choices are on the screen", await until(() => onScreen("用我的"), 2_000));
    await shot("info");
    await press("用我的");
    check("info: mine is saved, the customer set elsewhere stays", await until(async () => (await row()).title === "我的名字") && (await row()).customerName === "Müller");
    check("info: the dialog closes", await until(async () => (await page.locator("dialog[open]").count()) === 0));
  });

  await part("The publish dialog", async () => {
    const link = () => only(db.select().from(publications).where(eq(publications.deckId, deck.id)));
    const CHANGED = sentence("zh", msg("slides.changed"));
    await open(`/slides/${deck.id}?tab=publish`);
    await elsewhere((s) => s.replace("# 第一页", "# 第一页（别处改的）"));
    await press("发布", formOf("expiresAt"));
    check("publish: slides that changed since the dialog opened are not published, it says so", await until(() => seen(CHANGED)) && !(await link()));
    await shot("publish-changed");
    await page.waitForTimeout(800);
    await press("发布", formOf("expiresAt"));
    check("publish: pressed again, the latest is published", await until(async () => !!(await link())));
    await db.update(publications).set({ passwordHash: await hashPassword("theirs-1234"), expiresAt: new Date("2031-07-08T12:00:00Z") }).where(eq(publications.deckId, deck.id));
    const hash = (await link()).passwordHash;
    await until(() => seen("已发布"));
    await field("expiresAt").fill("2030-05-06");
    await press("保存设置", formOf("expiresAt"));
    check("publish: a date both changed asks", await clashes("「有效期至」：别处改成了「2031-07-08」，你填的是「2030-05-06」。"), await formOf("expiresAt").innerText());
    await press("用我的");
    check("publish: mine is saved, the password set elsewhere stays", await until(async () => (await link()).expiresAt?.toISOString().slice(0, 10) === "2030-05-06") && (await link()).passwordHash === hash);
    check("publish: the dialog now knows there is a password", await until(() => seen("当前已设密码")));
    await field("requireEmail").check();
    await press("保存设置", formOf("expiresAt"));
    check("publish: an empty password box keeps the password", await until(async () => (await link()).requireEmail) && (await link()).passwordHash === hash);
    await db.update(publications).set({ passwordHash: await hashPassword("theirs-5678") }).where(eq(publications.deckId, deck.id));
    await field("password").fill("mine-9999");
    await press("保存设置", formOf("expiresAt"));
    check("publish: a password both changed asks, without showing either", await clashes("「访问密码」在别处也改过。"));
    const before = (await link()).passwordHash;
    await press("用我的");
    check("publish: my password is set", await until(async () => (await link()).passwordHash !== before));
    await page.locator("[data-pw-toggle]").uncheck();
    await press("保存设置", formOf("expiresAt"));
    check("publish: switching it off removes it", await until(async () => (await link()).passwordHash === null));
  });

  await part("One number, changed on both sides", async () => {
    const pick = async (n: number, nav = "页面") => { await drawer(nav); await page.locator(`nav[aria-label="${nav}"] button`).nth(n - 1).click(); };
    const number = async () => (await only(db.select().from(deckValues).where(eq(deckValues.deckId, deck.id)))).data;
    const setNumber = async (value: number) => db.update(deckValues).set({ data: { ...(await number()), value } }).where(eq(deckValues.deckId, deck.id));
    await open(`/slides/${deck.id}?tab=data`);
    await pick(2);
    await drawer("工具");
    const days = page.getByLabel("交期", { exact: true });
    await setNumber(45);
    await days.fill("60");
    await days.press("Enter");
    check("number: both changed it, so it asks", await until(() => seen(/刚在别处改成了 45/)) && (await number()).value === 45, JSON.stringify(await number()));
    check("number: mine is still in the box", (await days.inputValue()).includes("60"));
    await shot("number");
    await press("用我填的");
    check("number: use mine saves it", await until(async () => (await number()).value === 60), JSON.stringify(await number()));
    await until(async () => !(await seen(/刚在别处改成了/)));
    await setNumber(50);
    await days.fill("70");
    await days.press("Enter");
    await until(() => seen(/刚在别处改成了 50/));
    await press("用最新的");
    check("number: use the latest shows it and writes nothing", await until(async () => (await days.inputValue()).includes("50")) && (await number()).value === 50, await days.inputValue());
  });

  await part("Saving fails, then the AI and an earlier version", async () => {
    const chats: string[] = [];
    page.on("request", (r: any) => { if (/\/chat$/.test(r.url())) chats.push(r.url()); });
    await open(`/slides/${deck.id}?tab=text`);
    await cut();
    await write("# 第一页（没存上的）");
    await until(() => seen("刚才的修改没有存上"));
    await drawer("工具");
    await page.getByRole("group", { name: "工具" }).getByRole("button", { name: "AI", exact: true }).click();
    const ask = page.locator('textarea[aria-label^="说一句话"]');
    await ask.fill("全部重写");
    await page.getByRole("button", { name: "发送" }).click();
    check("the AI is not asked while my text is not saved, and it says why", await until(() => seen("所以这一步先停下了")) && chats.length === 0, chats);
    check("what I asked is still there", await until(async () => (await ask.inputValue()) === "全部重写"));
    await close();
    await shot("ai-stopped");
    await page.unroute(posts);
    await press("重新保存并继续");
    check("save again and continue: the AI writes", await until(async () => (await row()).markdown.includes("第三季度经营汇报") && !(await row()).lockedBy, 30_000), (await row()).markdown);
    const history = await db.select().from(deckVersions).where(eq(deckVersions.deckId, deck.id));
    await page.waitForTimeout(1_500);
    await open(`/slides/${deck.id}?tab=text`);
    await cut();
    await write("# 回退前没存上的");
    await until(() => seen("刚才的修改没有存上"));
    await press("更多");
    await page.getByRole("menuitem", { name: "版本" }).click();
    await page.getByRole("button", { name: "回退到这版" }).last().click();
    check("going back stops too, and it says why", await until(() => seen("所以这一步先停下了")) && (await row()).markdown.includes("第三季度经营汇报"));
    await shot("restore-stopped");
    await page.unroute(posts);
    await press("重新保存并继续");
    const first = history.sort((x, y) => x.version - y.version)[0];
    check("save again and continue: the earlier version is back", await until(async () => (await row()).markdown.trim() === first.markdown.trim(), 20_000), (await row()).markdown);
  });

  await part("A browser with no room to keep the text", async () => {
    await open(`/slides/${deck.id}?tab=text`);
    await page.evaluate("Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }");
    await cut();
    await write("# 浏览器存不下的");
    check("no room: it says the text goes with a refresh, and offers to copy it", await until(() => seen("这个浏览器存不下这些字")) && await page.getByRole("button", { name: "复制全部文字" }).isVisible());
    check("no room: the note fits the screen", (await wide()) <= 0, await wide());
    await shot("no-room");
    await page.unroute(posts);
    await press("重试");
    check("no room: once saved the warning goes", await until(async () => (await row()).markdown.includes("浏览器存不下的") && !(await seen("这个浏览器存不下这些字"))));
  });

  /** Keeps the answers to what this page sends until `release`. */
  const hold = async () => {
    let release = () => {}, answered = false;
    const gate = new Promise<void>((go) => { release = go; });
    // not "requestfinished": Chromium tells that late or never for an answer Next stops reading
    const done = (r: any) => { if (r.request().method() === "POST") answered = true; };
    page.on("response", done);
    await page.route("**/*", async (r: any) => { if (r.request().method() === "POST") await gate; await r.continue().catch(() => {}); });
    return { release, answered: () => answered, end: async () => { page.off("response", done); await page.unrouteAll({ behavior: "ignoreErrors" }); } };
  };
  /** Types key by key into the box that has the cursor. The answer comes after the 6th key, and typing goes on for 10 keys after it. */
  const typeThrough = async (h: Awaited<ReturnType<typeof hold>>, start: string) => {
    await page.evaluate("document.activeElement.typing = true");
    let text = "", since = 0;
    for (let i = 0; i < 150 && since < 10; i++) {
      const key = i < start.length ? start[i] : "abcdefghijklmnopqrstuvwxyz"[i % 26];
      await page.keyboard.type(key);
      text += key;
      if (i === 5) h.release();
      if (h.answered()) since++;
      await page.waitForTimeout(40);
    }
    return { text, landed: since === 10, ...(await page.evaluate("({ same: document.activeElement.typing === true, now: document.activeElement.value ?? null })") as { same: boolean; now: string | null }) };
  };
  const cards = async () => { await open("/knowledge?tab=cards"); await page.evaluate("document.querySelectorAll('details').forEach((d) => { d.open = true; })"); };
  const names = page.locator('input[placeholder="参数名"]');
  const values = () => names.evaluateAll((els: any[]) => els.map((e) => e.value)) as Promise<string[]>;

  await part("Typing: the next spec while the last one is saved", async () => {
    const ROUNDS = 20, lost: string[] = [], moved: string[] = [];
    let landed = 0, stored = 0;
    await cards();
    for (let i = 0; i < ROUNDS; i++) {
      await names.last().fill(`新${i}`);
      await page.locator(`input[aria-label="新${i}"]`).fill("1");
      if (i % 4 === 3) { const { [`参数${i}`]: _, ...rest } = (await card()).specs; await db.update(productCards).set({ specs: { ...rest, [`别处${i}`]: { value: "2" } } }).where(eq(productCards.id, cardId)); }
      const h = await hold();
      await press("保存", formOf("moq"));
      await names.last().click();
      const r = await typeThrough(h, `r${i}-`);
      await h.end();
      if (r.landed) landed++;
      if (!(await values()).includes(r.text)) lost.push(`${r.text} became ${(await values()).filter((v) => v.startsWith(`r${i}-`))}`);
      if (!r.same || r.now !== r.text) moved.push(String(i));
      if (`新${i}` in (await card()).specs) stored++;
    }
    check(`next spec: the answer came while typing, ${ROUNDS} times`, landed === ROUNDS && stored === ROUNDS, `${landed}, saved ${stored}`);
    check(`next spec: no key is lost, ${ROUNDS} times`, lost.length === 0, `${lost.length} lost: ${lost.slice(0, 3).join("; ")}`);
    check(`next spec: the cursor stays in the same box, ${ROUNDS} times`, moved.length === 0, `${moved.length} moved: ${moved}`);
  }, true);

  await part("Typing: the steps after which a spec name was lost once", async () => {
    const lost: string[] = [];
    await cards();
    for (let i = 0; i < 10; i++) {
      await db.update(productCards).set({ moq: { value: `${700 + i}` } }).where(eq(productCards.id, cardId));
      await field("moq").fill(`${950 + i}`);
      await press("保存", formOf("moq"));
      await clashes(`你填的是「${950 + i}」`);
      const h = await hold();
      await press("用最新的");
      setTimeout(h.release, i * 12);
      await page.locator('input[aria-label="参数24"]').fill(`${i}`);
      await names.last().fill(`重${i}`);
      await until(h.answered);
      await page.waitForTimeout(300);
      await h.end();
      if (!(await values()).includes(`重${i}`)) lost.push(String(i));
    }
    check("the steps of the one loss: nothing is lost, 10 times", lost.length === 0, lost);
  }, true);

  if (engine === "chromium") await part("Typing: Chinese input being composed", async () => {
    const cdp = await context.newCDPSession(page);
    const broken: string[] = [];
    await cards();
    for (let i = 0; i < 5; i++) {
      await names.last().fill(`拼${i}`);
      await page.locator(`input[aria-label="拼${i}"]`).fill("1");
      const h = await hold();
      await press("保存", formOf("moq"));
      await names.last().click();
      await page.evaluate("(() => { const el = document.activeElement; el.ends = 0; el.typing = true; el.addEventListener('compositionend', () => el.ends++); })()");
      let since = 0, text = "";
      for (let k = 0; k < 60 && since < 6; k++) {
        text = "zhongwen".slice(0, (k % 8) + 1);
        await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
        if (k === 3) h.release();
        if (h.answered()) since++;
        await page.waitForTimeout(50);
      }
      const during = await page.evaluate("document.activeElement.ends");
      await cdp.send("Input.insertText", { text: `中文${i}` });
      await h.end();
      const now = await page.evaluate("({ same: document.activeElement.typing === true, now: document.activeElement.value })") as { same: boolean; now: string };
      if (since < 6 || during !== 0 || !now.same || now.now !== `中文${i}`) broken.push(`${i}: ended ${during}, ${JSON.stringify(now)}`);
    }
    check("composing Chinese is not interrupted, 5 times", broken.length === 0, broken.join("; "));
  }, true);

  await part("Typing: a field put back while it is saved", async () => {
    const wrong: string[] = [];
    await cards();
    for (let i = 0; i < 3; i++) {
      const was = await field("moq").inputValue();
      await field("moq").fill(`${3000 + i}`);
      const h = await hold();
      await press("保存", formOf("moq"));
      await field("moq").fill(was);
      h.release();
      await until(h.answered);
      await page.waitForTimeout(400);
      await h.end();
      const now = await field("moq").inputValue();
      if (now !== was) wrong.push(`${was} became ${now}`);
      await press("保存", formOf("moq"));
      await until(async () => (await card()).moq?.value === was, 3_000);
      if ((await card()).moq?.value !== was) wrong.push(`${was} not saved`);
    }
    check("a field put back during its save stays put back and can be saved, 3 times", wrong.length === 0, wrong.join("; "));
  }, true);

  await part("Typing: the next term while the last one is saved", async () => {
    const lost: string[] = [];
    await open("/knowledge?tab=glossary");
    for (let i = 0; i < 5; i++) {
      await field("term").fill(`词${i}`);
      await field("t_en").fill("word");
      const h = await hold();
      await press("保存", formOf("term"));
      await field("term").selectText();
      const r = await typeThrough(h, `t${i}-`);
      await h.end();
      if (!r.landed || !r.same || r.now !== r.text || (await field("t_en").inputValue()) !== "") lost.push(`${r.text} became ${r.now}, en ${await field("t_en").inputValue()}`);
    }
    check("next term: nothing typed is cleared, what was saved is, 5 times", lost.length === 0, lost.join("; "));
  }, true);

  await part("Typing: the info dialog", async () => {
    const lost: string[] = [];
    for (let i = 0; i < 3; i++) {
      await open(`/slides/${deck.id}?tab=info`);
      await field("title").fill(`名字${i}`);
      const h = await hold();
      await press("保存", formOf("title"));
      await field("customerName").selectText();
      const r = await typeThrough(h, `c${i}-`);
      await h.end();
      if (!r.landed || !r.same || r.now !== r.text) lost.push(`${r.text} became ${r.now}`);
    }
    check("info: the dialog stays while something in it is not saved, 3 times", lost.length === 0, lost.join("; "));
    const [dept] = await db.insert(departments).values({ orgId: org.id, name: "外贸部" }).returning();
    await db.update(decks).set({ departmentId: dept.id, period: "2026-W51" }).where(eq(decks.id, deck.id));
    await open(`/slides/${deck.id}?tab=info`);
    await until(() => field("departmentId").isEnabled());
    await field("title").fill("又一个名字");
    await db.update(decks).set({ departmentId: null, period: null }).where(eq(decks.id, deck.id));
    const h = await hold();
    await press("保存", formOf("title"));
    await field("period").selectText();
    const r = await typeThrough(h, "2026-");
    await h.end();
    check("info: the period being typed stays when the department was taken off elsewhere", r.landed && r.same && r.now === r.text, JSON.stringify(r));
  }, true);

  await part("Typing: the password in the publish dialog", async () => {
    const link = () => only(db.select().from(publications).where(eq(publications.deckId, deck.id)));
    await db.delete(publications).where(eq(publications.deckId, deck.id));
    await open(`/slides/${deck.id}?tab=publish`);
    let h = await hold();
    await formOf("expiresAt").locator('button[type="submit"]').click();
    await page.locator("[data-pw-toggle]").check();
    await field("password").click();
    const r = await typeThrough(h, "pw-");
    await h.end();
    check("password: typing it while the first publish is answered", r.landed && r.same && r.now === r.text && !!(await link()), JSON.stringify(r));
    await db.update(publications).set({ passwordHash: await hashPassword("theirs-1234") }).where(eq(publications.deckId, deck.id));
    await open(`/slides/${deck.id}?tab=publish`);
    await field("requireEmail").check();
    await db.update(publications).set({ passwordHash: null }).where(eq(publications.deckId, deck.id));
    h = await hold();
    await formOf("expiresAt").locator('button[type="submit"]').click();
    await field("password").click();
    await page.evaluate("document.activeElement.typing = true");
    h.release();
    await until(h.answered);
    await page.waitForTimeout(500);
    await page.keyboard.type("later", { delay: 40 });
    await h.end();
    const now = await page.evaluate("({ same: document.activeElement.typing === true, now: document.activeElement.value ?? null })") as { same: boolean; now: string | null };
    check("password: the box under the cursor stays when the link lost its password elsewhere", now.same && now.now === "later", JSON.stringify(now));
  }, true);

  await part("In English", async () => {
    await db.update(users).set({ lang: "en" }).where(eq(users.id, user.id));
    await context.addCookies([{ name: "lang", value: "en", url: SITE }]);
    await open(`/slides/${deck.id}?tab=text`);
    await elsewhere((s) => s.replace("浏览器存不下的", "changed elsewhere"));
    await write("# typed here", "Tools");
    check("English: slides both changed", await until(() => seen(/both of you changed these slides: 1/)));
    check("English: both answers are there", await page.getByRole("button", { name: "Use mine", exact: true }).first().isVisible() && await page.getByRole("button", { name: "Use the latest", exact: true }).first().isVisible());
    await shot("english-slides");
    await press("Use the latest");
    await until(async () => !(await seen(/both of you changed these slides/)));
    await open("/knowledge?tab=cards");
    await page.evaluate("document.querySelectorAll('details').forEach((d) => { d.open = true; })");
    await db.update(productCards).set({ moq: { value: "1000" } }).where(eq(productCards.id, cardId));
    await field("moq").fill("1200");
    await press("Save", formOf("moq"));
    check("English: a form both changed", await clashes("MOQ: someone changed it to “1000”. You entered “1200”."));
    check("English: no Chinese in the question", !/[\u4e00-\u9fff]/.test(await formOf("moq").getByRole("alert").innerText()), await formOf("moq").getByRole("alert").innerText());
    await page.getByRole("button", { name: "Use mine", exact: true }).first().scrollIntoViewIfNeeded();
    await shot("english-form");
  });

  await context.close();
}

// Saves in the same instant: every connection of the pool sends its own.
if (part === "postgres") {
  const [user] = await db.insert(users).values({ email: "instant@example.com" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "instant" }).returning();
  await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" });
  const [{ id }] = await db.insert(productCards).values({ orgId: org.id, model: "VB-500", name: "同时", moq: { value: "0" } }).returning();
  let one = 0, right = 0, both = 0, was = "0", site = "", mark = "";
  const [{ settings }] = await db.select().from(orgs).where(eq(orgs.id, org.id));
  mark = settings.docDefaults?.watermark ? "on" : "";
  for (let round = 1; round <= 40; round++) {
    const typed = Array.from({ length: 5 }, (_, i) => `${round}-${i}`);
    const told = await Promise.all(typed.map((now) => actAs(user.id, () => updateCard(org.id, id, { moq: { was, now } }))));
    const won = told.flatMap((r, i) => (r.value?.ok ? [typed[i]] : []));
    if (won.length === 1) one++;
    was = (await db.select().from(productCards).where(eq(productCards.id, id)))[0].moq!.value;
    if (won[0] === was) right++;
    const next = { site: `https://${round}.example`, mark: mark ? "" : "on" };
    await Promise.all([
      actAs(user.id, () => updateBrand(org.id, { website: { was: site, now: next.site } })),
      actAs(user.id, () => saveDocDefaults(org.id, { watermark: { was: mark, now: next.mark } })),
      actAs(user.id, () => updateBrand(org.id, { repeatNotifyMinutes: { was: String(59 + round), now: String(60 + round) } })),
    ]);
    ({ site, mark } = next);
    const [o] = await db.select().from(orgs).where(eq(orgs.id, org.id));
    if (o.brand.website === site && !!o.settings.docDefaults?.watermark === !!mark && o.settings.repeatNotifyMinutes === 60 + round) both++;
  }
  report("postgres", "of 5 saves of one field in the same instant one is accepted, 40 times", one === 40, one);
  report("postgres", "and it is the one that is there", right === 40, right);
  report("postgres", "three saves of two forms on the same row in the same instant are all there, 40 times", both === 40, both);
}

for (const engine of ENGINES.filter((e) => e === part)) {
  const browser = await browsers[engine].launch();
  const results = await Promise.allSettled(VIEWS.map((v) => walk(engine, browser, v)));
  for (const r of results) if (r.status === "rejected") console.log(`FAIL ${engine}`, String(r.reason?.stack ?? r.reason).slice(0, 900));
  await browser.close();
}
const expected = part === "postgres" ? 3 : VIEWS.length * (PER_WALK + (part === "chromium" ? 1 : 0));
console.log(`checks (${part}${before ? ", old code" : ""}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(before || passed === expected ? 0 : 1);
