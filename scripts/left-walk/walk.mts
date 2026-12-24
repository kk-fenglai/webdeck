// Temporary: fix/left-members in real browsers, against a production build and a real PostgreSQL.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en
// On a desktop Lin also works for a second company; on a phone they belong to no other.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { and, eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { members, notifications } from "../../apps/web/lib/db/schema";
import { translate } from "../../apps/web/lib/i18n/core";
import { SPACE_COOKIE, spaceCookie } from "../../apps/web/lib/spaces";
import { company, companyRobot } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = process.env.SITE ?? "http://localhost:3000";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const part = `${engine}-${view}-${lang}`, phone = view === "phone", full = engine === "chromium";
const viewport = phone ? { width: 390, height: 844 } : { width: 1366, height: 900 };
const t = (zh: string, more?: Record<string, string | number>) => translate(lang, zh, more);
/** Word for word, so that a change of either text shows. */
const CONFIRM = {
  zh: (email: string) => `移除 ${email}？其方案会保留。再请回来时，要重新分部门、重新授权，群机器人和 Claude 连接也要重新添加。`,
  en: (email: string) => `Remove ${email}? Their proposals are kept. If you invite them back, you will have to add them to departments and give them access again, and they will have to set up their group bots and Claude connection again.`,
}[lang];
const LINE = (what: string) => `${what}是 Lin Wei 做的，这位同事已不在公司，所以提醒发给管理员。`;

let expected = 0, ran = 0, passed = 0;
type Check = (what: string, ok: boolean, more?: unknown) => void;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => Promise<boolean> | boolean, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await pause(100); } return false; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** `checks` parts of the walk; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = async (name: string, checks: number, run: (check: Check) => Promise<void>) => {
  expected += checks;
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
  try { await run(check); } catch (e) { console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900)); }
  if (mine !== checks) console.log(`FAIL ${part}: ${name}: ${checks} checks expected, ${mine} ran`);
};
const shot = async (name: string, page: any) => {
  const data: Buffer = await page.screenshot({ type: "jpeg", quality: 40 });
  appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
};
const sent = () => (existsSync(process.env.SENT!) ? readFileSync(process.env.SENT!, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []) as { to: string; subject: string; text: string }[];

const browser = await web("playwright-core")[engine].launch({ executablePath: process.env.BROWSER || undefined });
const c = await company(part, lang), { a, b } = c;
if (phone) await db.delete(members).where(eq(members.id, b.lin));

/** A window: a visitor's, or with `who` that person's, signed in and in company a. */
async function open(who?: "boss" | "lin") {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Shanghai", locale: lang === "en" ? "en-GB" : "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.route((u: URL) => u.hostname !== "localhost", (route: any) => route.abort());
  const cookies = [["lang", lang], ["tz", "Asia/Shanghai"]];
  if (who) cookies.push(["authjs.session-token", await encode({ token: { sub: c.id(who) }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })], [SPACE_COOKIE, spaceCookie(c.id(who), a.org)]);
  await context.addCookies(cookies.map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const at = () => new URL(page.url()).pathname;
  /** Loads the page and waits until it answers to clicks. */
  const go = async (path: string) => { await page.goto(SITE + path, { waitUntil: "load", timeout: 60_000 }); if (who) await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {}); return at(); };
  return { context, page, go, at };
}
type Window = Awaited<ReturnType<typeof open>>;

/** What of company a a page shows, and what of it was sent to the browser at all: a click inside the site leaves the page it came from in the document. */
const shownIn = async (page: any) => { const text = `${await page.title()} ${await page.locator("body").innerText()}`; return a.words.filter((w) => text.includes(w)); };
const wordsIn = async (page: any) => { const html = await page.content() as string; return a.words.filter((w) => html.includes(w)); };
/** Everything sent because a visitor opened the link, once its alert is done with: the robots by their key, people by their address. */
async function visited(link: Awaited<ReturnType<typeof a.link>>) {
  const visitor = await open();
  await visitor.go(`/p/${link.slug}`);
  const records = () => db.select().from(notifications).where(eq(notifications.publicationId, link.pub));
  const done = await until(async () => { const r = await records(); return r.length > 0 && r.every((x) => x.channel !== "-"); }, 30_000);
  await visitor.context.close();
  const mine = sent().filter((s) => s.text.includes(`${link.path}?tab=analytics`));
  return { done, to: mine.map((s) => s.to).sort(), texts: mine.map((s) => s.text), records: (await records()).map((r) => `${r.channel} ${r.status} ${r.error}`) };
}
const connected = async (page: any) => (await page.request.post(`${SITE}/api/mcp`, { headers: { authorization: `Bearer ${a.tokenOf("lin")}` }, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status() as number;
const mailSwitch = (w: Window) => w.page.getByRole("checkbox", { name: t("邮件提醒"), exact: true });
async function setSwitch(w: Window) {
  await w.go("/settings/account");
  await w.page.locator("label", { has: mailSwitch(w) }).click();
  await w.page.waitForURL(/saved=email/);
  await w.go("/settings/account");
  return await mailSwitch(w).isChecked() as boolean;
}
const row = (w: Window) => w.page.locator("li", { hasText: c.email("lin") });
/** Presses "remove" at Lin and answers the box; what the box said. */
async function pressRemove(w: Window, yes: boolean) {
  const boxes: [string, string][] = [];
  w.page.once("dialog", async (d: any) => { boxes.push([d.type(), d.message()]); await (yes ? d.accept() : d.dismiss()); });
  await row(w).getByRole("button", { name: t("移除"), exact: true }).click();
  await until(() => boxes.length > 0);
  return boxes;
}

const own = await a.link("offer"), boss = await open("boss"), lin = await open("lin");
const PAGES = ["/home", "/dashboard", "/settings", "/settings/account", own.path, ...(full ? ["/home?view=mine", "/home?view=shared", "/knowledge", "/settings/departments", `${own.path}?tab=analytics`, `/slides/${a.secret}`, `/slides/${a.team}`] : [])];
const FILES = [`/api/decks/${own.deck}/preview`, `/api/decks/${a.secret}/preview`, ...(full ? [`/api/decks/${own.deck}/pdf`, `/api/decks/${own.deck}/preview?download=1`] : [])];

await step("before", 3, async (check) => {
  const seen: Record<string, string[]> = {};
  for (const path of ["/settings", own.path, `/slides/${a.secret}`, `/slides/${a.team}`]) { await lin.go(path); seen[path] = await wordsIn(lin.page); }
  check("Lin sees the company, their project, the one shared with them and the department's", seen["/settings"].includes(a.name) && Object.entries(seen).slice(1).every(([, w]) => w.includes(a.words[1])), seen);
  const files = await Promise.all(FILES.slice(0, 2).map(async (f) => (await (await lin.page.request.get(SITE + f)).text()).includes("First part")));
  check("and what the projects say", files.every(Boolean), files);
  check("their Claude connection works", await connected(lin.page) === 200);
});

await step("mail switch", 5, async (check) => {
  await lin.go("/settings/account");
  check("it is on at first", await mailSwitch(lin).isChecked());
  check("turned off, it is off after loading the page again", !await setSwitch(lin));
  await shot("switch-off", lin.page);
  const off = await visited(await a.link("off"));
  check("a visitor opens the link: the robot hears of it, no mail is sent", off.done && same(off.to, [`${a.org}-lin`]), off);
  check("turned on, it is on after loading the page again", await setSwitch(lin));
  const on = await visited(await a.link("on"));
  check("a visitor opens the link: the mail is sent too", on.done && same(on.to, [`${a.org}-lin`, c.email("lin")].sort()), on);
});

await step("the box", 3, async (check) => {
  await boss.go("/settings");
  await row(boss).scrollIntoViewIfNeeded();
  await shot("team", boss.page);
  const at = await row(boss).evaluate((li: HTMLElement) => ({ row: li.scrollWidth - li.clientWidth, page: document.documentElement.scrollWidth - innerWidth, right: Math.max(...[...li.querySelectorAll("button, span, select")].map((e) => e.getBoundingClientRect().right)) }));
  check("Lin's row and its buttons are in the window", at.row <= 1 && at.page <= 1 && at.right <= viewport.width, at);
  const boxes = await pressRemove(boss, false);
  check("it asks, with every word", same(boxes, [["confirm", CONFIRM(c.email("lin"))]]), boxes);
  await pause(500);
  await boss.go("/settings");
  check("answered with no, nothing happens", await row(boss).count() === 1);
});

await step("removed", 6, async (check) => {
  await lin.go("/settings");
  const boxes = await pressRemove(boss, true);
  check("answered with yes, Lin is off the list", boxes.length === 1 && await until(async () => await row(boss).count() === 0), [boxes, boss.page.url()]);
  await shot("removed", boss.page);

  // the window Lin had open: a click inside it, without loading the site anew
  await lin.page.locator('main a[href="/settings/account"]').click();
  await until(() => lin.at() === (phone ? "/onboarding" : "/settings/account"), 10_000);
  await until(async () => (await shownIn(lin.page)).length === 0, 10_000);
  check("in the window Lin had open, a click leads to nothing of the company", (await shownIn(lin.page)).length === 0 && lin.at() === (phone ? "/onboarding" : "/settings/account"), [lin.page.url(), await shownIn(lin.page)]);
  await shot("lin-after-click", lin.page);

  const ends: Record<string, [string, string[]]> = {};
  for (const path of PAGES) { await lin.go(path); if (phone) await until(() => lin.at() === "/onboarding", 5_000); ends[path] = [lin.at(), await wordsIn(lin.page)]; }
  check(`${PAGES.length} addresses of the company show nothing of it`, Object.values(ends).every(([, w]) => !w.length), ends);
  await lin.go("/settings");
  check(phone ? "they all lead to making a company of one's own" : "the other company is as it was", phone ? Object.values(ends).every(([at]) => at === "/onboarding") : (await lin.page.content()).includes(b.name), [ends, lin.page.url()]);
  await shot("lin-settings", lin.page);

  const files = await Promise.all(FILES.map(async (f) => { const r = await lin.page.request.get(SITE + f), text = await r.text(); return [f, r.status(), r.headers()["content-type"], text.includes("First part") || a.words.some((w) => text.includes(w))]; }));
  check("nor do the projects' files", files.every(([, status, type, has]) => !has && !String(type).includes("pdf") && (status === 404 || phone)), files);
  check("the Claude connection is refused", await connected(lin.page) === 401);
});

const admins = [c.email("boss"), c.email("boss2")].sort();
await step("alerts once Lin has left", full ? 3 : 1, async (check) => {
  const slides = await visited(await a.link("left"));
  check("no company robot: both admins get the mail, with the line why, and Lin nothing", slides.done && same(slides.to, admins) && slides.texts.every((x) => x.split("\n").includes(LINE("这份幻灯片"))), slides);
  if (!full) return;
  const page = await visited(await a.link("left-page", "page"));
  check("a web page: the same, called a page", page.done && same(page.to, admins) && page.texts.every((x) => x.split("\n").includes(LINE("这个页面"))), page);
  await companyRobot(a.org);
  const robot = await visited(await a.link("left-robot"));
  check("with a company robot: only the robot, without the line", robot.done && same(robot.to, [`${a.org}-all`]) && !robot.texts.join().includes("已不在公司"), robot);
});

await step("asked back", 7, async (check) => {
  await boss.go("/settings");
  await boss.page.locator("input[name=email]").fill(c.email("lin"));
  await boss.page.getByRole("button", { name: t("发送邀请"), exact: true }).click();
  await boss.page.waitForURL(/saved=invite/);
  const link = (await boss.page.locator("code", { hasText: "invite=" }).first().innerText()).trim();
  await until(() => sent().some((s) => s.to === c.email("lin") && s.text.includes(link)));
  check("the invitation goes to Lin, with the link the admin sees", sent().filter((s) => s.to === c.email("lin") && s.text.includes(link)).length === 1, link);
  await lin.page.goto(link, { waitUntil: "load" });
  await lin.page.getByRole("button", { name: t("加入"), exact: true }).click();
  await lin.page.waitForURL(/\/home/);
  await lin.go("/settings");
  check("Lin is in the company again", (await lin.page.content()).includes(a.name), lin.page.url());
  const back = await db.select().from(members).where(and(eq(members.orgId, a.org), eq(members.userId, c.id("lin"))));

  await boss.go("/settings/departments");
  const inDepartments = await boss.page.locator("article ul li").allInnerTexts() as string[];
  check("in no department, while Rep is in both", back.length === 1 && inDepartments.length === 2 && inDepartments.every((x) => x.includes("Rep Zhao")), inDepartments);
  await shot("departments", boss.page);

  const seen: Record<string, boolean> = {};
  for (const path of [own.path, `/slides/${a.secret}`, `/slides/${a.team}`]) { await lin.go(path); seen[path] = (await lin.page.content() as string).includes(a.words[1]); }
  check("their own project opens, those once shared with them and the department do not", same(Object.values(seen), [true, false, false]), seen);

  await lin.go("/settings/account");
  const account = await lin.page.locator("body").innerText() as string;
  check("no robot and no Claude connection of theirs, and mail on as for anyone new", !account.includes(`· ${t("仅我")}`) && !account.includes("laptop of lin") && account.includes(t("访问令牌")) && await mailSwitch(lin).isChecked(), account.slice(0, 900));
  await shot("account-back", lin.page);
  check("the old Claude connection stays refused", await connected(lin.page) === 401);
  const alert = await visited(await a.link("back"));
  check("alerts go to Lin again, not to the admins", alert.done && same(alert.to, [c.email("lin"), ...(full ? [`${a.org}-all`] : [])].sort()), alert);
});

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
