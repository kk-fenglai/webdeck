// Temporary: the record of alerts under "Who viewed" in real browsers, against a production build and a real PostgreSQL. SIDE says before or after the change.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { and, eq } from "drizzle-orm";
import { encode } from "next-auth/jwt";
import { db } from "../../apps/web/lib/db/index";
import { deckPermissions, decks, members, notifications, orgs, users, visitors, visits } from "../../apps/web/lib/db/schema";
import { createPageVersion, publishDeck } from "../../apps/web/lib/publish";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", after = process.env.SIDE !== "before";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const part = `${process.env.TAG ?? ""}${engine}-${view}-${lang}`, phone = view === "phone";
type Kind = "page" | "slides";

// The words as they are on the slides today, not taken from the site's own list.
const SAYS = {
  zh: {
    heading: "提醒记录", none: "暂无", nobody: "还没有人打开过", real: "首次打开 · email · 失败: HTTP 422 validation_error",
    made: [
      "首次打开 · email", "再次打开 · - · 已合并", "按钮点击 · - · 一小时内提醒太多，没有发送",
      "按钮点击 · dingtalk · 失败: 没有发送：钉钉机器人的安全设置拒收了这条消息。请到钉钉打开这个机器人的设置，安全设置只选「自定义关键词」，填 Allpage，保存后到「个人账号」的「我的提醒」里点「测试」",
      "首次打开 · wecom · 失败: 没有发送：这个机器人的地址不是企业微信或钉钉的官方地址，或者类型选错了。添加它的人或管理员可以在「个人账号」里删除它，再重新添加",
      "首次打开 · email · 失败: timed out", "首次打开 · wecom · 发送失败",
    ],
  },
  en: {
    heading: "Alerts sent", none: "None yet", nobody: "Nobody has opened it yet", real: "First open · email · failed: HTTP 422 validation_error",
    made: [
      "First open · email", "Opened again · - · merged", "Button clicks · - · Not sent: too many alerts within an hour",
      "Button clicks · dingtalk · failed: Not sent: the DingTalk bot's security settings refused this message. Open the bot's settings in DingTalk, choose only “custom keyword” under security, enter Allpage, save, then click Test under “My alerts” in My account",
      "First open · wecom · failed: Not sent: this bot's address is not an official WeCom or DingTalk address, or the wrong type was chosen. Whoever added it, or an admin, can delete it under My account and add it again",
      "First open · email · failed: timed out", "First open · wecom · Send failed",
    ],
  },
}[lang];
const TARGET = "where-it-went", OTHER = "an old text";
const MADE = [
  ["first_open", "email", "sent", null], ["repeat_open", "-", "skipped", "merged"], ["click", "-", "skipped", "too-many"], ["click", "dingtalk", "failed", "errcode 310000"],
  ["first_open", "wecom", "failed", "robot.address"], ["first_open", "email", "failed", "timed out"], ["first_open", "wecom", "failed", OTHER],
] as const;

let ran = 0, passed = 0;
const CHECKS = 9, expected = CHECKS * 2;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 1500)); };
const note = (what: string) => console.log(`note ${part}: ${what}`);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Made-up people: the author, whose address the mail stand-in takes nothing for, a colleague who may edit, one who may only look, and someone of another company.
const id = (what: string) => `${part}-${what}`;
await db.insert(users).values(["refused", "editor", "viewer", "other"].map((who) => ({ id: id(who), email: `${who}-${part}@example.com`, name: who, lang, emailVerified: new Date() })));
const [org] = await db.insert(orgs).values(["kaiyue", "borealis"].map((name) => ({ id: id(name), slug: id(name), name: `${name} ${part}` }))).returning();
await db.insert(members).values([...["refused", "editor", "viewer"].map((who) => ({ orgId: org.id, userId: id(who), role: "rep" as const })), { orgId: id("borealis"), userId: id("other"), role: "admin" as const }]);

/** A published page or slides that everyone in the company may look at, and one colleague may edit. */
async function published(kind: Kind, title: string) {
  let [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: id("refused"), kind, title, lang, visibility: "org", markdown: kind === "slides" ? `# ${title}\n\nWe ship in 45 days.` : "" }).returning();
  if (kind === "page") {
    await createPageVersion(deck, `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1><p>We ship in 45 days.</p></body></html>`, id("refused"), "first", null);
    [deck] = await db.select().from(decks).where(eq(decks.id, deck.id));
  }
  await db.insert(deckPermissions).values({ deckId: deck.id, principalKind: "user", principalId: id("editor"), level: "edit" });
  const pub = await publishDeck(deck, org, id("refused"));
  return { deck, pub, path: `/${kind === "page" ? "pages" : "slides"}/${deck.id}?tab=analytics` };
}

const browser = await web("playwright-core")[engine].launch({ executablePath: process.env.BROWSER || undefined });
async function open(path: string, who?: string) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, locale: lang === "zh" ? "zh-CN" : "en-GB", timezoneId: "Asia/Shanghai", reducedMotion: "reduce", deviceScaleFactor: phone ? 2 : 1, ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.route((u: URL) => u.origin !== SITE, (route: any) => route.abort());
  const cookies = [["lang", lang], ["tz", "Asia/Shanghai"]];
  if (who) cookies.push([COOKIE, await encode({ token: { sub: id(who), sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE })]);
  await context.addCookies(cookies.map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (e: Error) => note(`error in the page at ${path}: ${String(e).slice(0, 300)}`));
  const answer = await page.goto(SITE + path, { waitUntil: "load", timeout: 60_000 });
  const sent: string = await answer.text().catch(() => "");
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  const tools = page.locator("header button[aria-expanded]").last();
  if (phone && await tools.count()) await tools.click();
  return { page, sent, status: answer.status() as number, close: () => context.close() };
}
type Window = Awaited<ReturnType<typeof open>>;
const panel = (w: Window) => w.page.locator("aside").last();
const record = (w: Window) => panel(w).locator("section").filter({ has: w.page.getByText(SAYS.heading, { exact: true }) });
const lines = async (w: Window) => ((await record(w).locator("li > span:first-child").allInnerTexts()) as string[]).map((l) => l.replace(/\s+/g, " ").trim());
const text = async (w: Window) => (await w.page.locator("body").innerText() as string).replace(/\s+/g, " ");
const fits = (w: Window) => panel(w).evaluate((aside: Element) => {
  const box = aside.getBoundingClientRect();
  return document.documentElement.scrollWidth <= innerWidth + 1 && box.right <= innerWidth + 1 && [...aside.querySelectorAll("section, section li, section li > span")].every((e) => { const b = e.getBoundingClientRect(); return b.left >= box.left - 1 && b.right <= box.right + 1 && e.scrollWidth <= e.clientWidth + 1; });
}) as Promise<boolean>;
const shot = async (name: string, w: Window) => {
  if (await record(w).count()) await record(w).scrollIntoViewIfNeeded();
  await w.page.evaluate(() => document.fonts.ready.then(() => {}));
  const data: Buffer = await w.page.screenshot({ type: "jpeg", quality: 60 });
  appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${after ? "after" : "before"}-${part}-${name} ${i} ${d}\n`).join(""));
};

async function walk(kind: Kind) {
  const shows = after || kind === "slides", all = shows ? [SAYS.real, ...SAYS.made] : [];
  const { pub, path, deck } = await published(kind, `Trail ${kind}`);
  const reader = await open(`/p/${pub.slug}`);
  let got: { status: string; error: string | null }[] = [];
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    got = await db.select({ status: notifications.status, error: notifications.error }).from(notifications).where(and(eq(notifications.publicationId, pub.id), eq(notifications.channel, "email")));
    if (got.length) break;
  }
  check(`${kind}: someone opened the link, and its alert was not sent`, same(got, [{ status: "failed", error: "HTTP 422 validation_error" }]), got);
  await reader.close();
  const now = Date.now();
  await db.insert(notifications).values(MADE.map(([of, channel, status, error], i) => ({ orgId: org.id, publicationId: pub.id, kind: of, channel, target: TARGET, status, error, createdAt: new Date(now - (i + 1) * 3_600_000) })));

  const author = await open(path, "refused");
  check(`${kind}: the author ${shows ? "sees every alert, newest first, with why it was not sent" : "sees no record of alerts"}`, await record(author).count() === (shows ? 1 : 0) && same(await lines(author), all), [await lines(author), await text(author)]);
  check(`${kind}: the panel fits`, await fits(author));
  check(`${kind}: neither where it went nor another reason is sent to the browser`, author.sent.includes(deck.title) && !author.sent.includes(TARGET) && !author.sent.includes(OTHER));
  await shot(`${kind}-author`, author);
  await author.close();

  const editor = await open(path, "editor");
  check(`${kind}: a colleague who may edit ${shows ? "sees the same" : "sees no record either"}`, same(await lines(editor), all), await lines(editor));
  await editor.close();

  const viewer = await open(path, "viewer");
  const seen = await text(viewer);
  check(`${kind}: a colleague who may only look opens it and gets no record`, viewer.status === 200 && seen.includes(deck.title) && !seen.includes(SAYS.heading) && !/HTTP 422|errcode|too-many|timed out|validation_error/.test(viewer.sent + seen), [viewer.status, seen]);
  await shot(`${kind}-viewer`, viewer);
  await viewer.close();

  const other = await open(path, "other"), nobody = await open(path);
  const kept = [other, nobody].every((w) => !w.sent.includes(deck.title) && !w.sent.includes("HTTP 422"));
  check(`${kind}: someone of another company, and someone not signed in, do not get in`, kept && other.status === 404 && new URL(nobody.page.url()).pathname === "/login", [other.status, nobody.page.url()]);
  await other.close(); await nobody.close();

  const quiet = await published(kind, `Quiet ${kind}`);
  const unopened = await open(quiet.path, "refused");
  check(`${kind}: with no opening yet, the panel says so`, (await text(unopened)).includes(SAYS.nobody) && await record(unopened).count() === 0, await text(unopened));
  await unopened.close();
  const [visitor] = await db.insert(visitors).values({ publicationId: quiet.pub.id, vid: id(kind), visits: 1 }).returning();
  await db.insert(visits).values({ id: id(kind), publicationId: quiet.pub.id, visitorId: visitor.id, version: 1, totalDwellMs: 42_000, maxScroll: 80 });
  const opened = await open(quiet.path, "refused");
  const says = await record(opened).count() ? (await record(opened).innerText() as string).replace(/\s+/g, " ").trim() : "";
  check(`${kind}: opened with no alert, it ${shows ? "says there is none" : "says nothing of alerts"}`, says === (shows ? `${SAYS.heading} ${SAYS.none}` : ""), says);
  await shot(`${kind}-none`, opened);
  await opened.close();
}

await Promise.all((["page", "slides"] as const).map((kind) => walk(kind).catch((e) => console.log(`FAIL ${part}: ${kind} broke off`, String((e as Error).stack ?? e).slice(0, 900)))));
await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
