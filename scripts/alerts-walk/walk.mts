// Temporary: the words of the record of alerts, and of the account page after a test message, in real browsers, against a production build and a real PostgreSQL. SIDE says before or after the change.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { and, eq } from "drizzle-orm";
import { encode } from "next-auth/jwt";
import { db } from "../../apps/web/lib/db/index";
import { deckPermissions, decks, members, notifications, notifyChannels, orgs, users, visitors, visits } from "../../apps/web/lib/db/schema";
import { createPageVersion, publishDeck } from "../../apps/web/lib/publish";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", after = process.env.SIDE !== "before";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", "zh" | "en"];
const part = `${process.env.TAG ?? ""}${engine}-${view}-${lang}`, phone = view === "phone";
type Kind = "page" | "slides";

// The words as they were settled, not taken from the site's own list.
const zh = lang === "zh", pick = (a: string, b: string) => (zh ? a : b);
const GONE = pick("这个群机器人不能用了。请添加它的人或管理员在群里新建一个，再到「个人账号」换掉旧的", "This group bot no longer works. Whoever added it, or an admin, can create a new one in the group and replace the old one under My account");
const REFUSED = pick("钉钉拒收了。请在钉钉把这个机器人的安全设置改成只选「自定义关键词」，填 Allpage", "DingTalk refused it. In DingTalk, set this bot's security to “custom keyword” only and enter Allpage");
const REFUSED_BEFORE = pick("没有发送：钉钉机器人的安全设置拒收了这条消息。请到钉钉打开这个机器人的设置，安全设置只选「自定义关键词」，填 Allpage，保存后到「个人账号」的「我的提醒」里点「测试」", "Not sent: the DingTalk bot's security settings refused this message. Open the bot's settings in DingTalk, choose only “custom keyword” under security, enter Allpage, save, then click Test under “My alerts” in My account");
const FAILED = pick("发送失败", "Send failed"), UNSURE = pick("不确定有没有发到群里，请先去群里看看。", "We can't tell whether the message reached the group. Check the group first.");
const NOT_SENT = pick("没有发出去，你不用处理", "Not sent. Nothing you need to do"), MAYBE = pick("不确定有没有送到，你不用处理", "We can't tell whether it arrived. Nothing you need to do");
const OPEN = pick("首次打开", "First open"), AGAIN = pick("再次打开", "Opened again"), CLICK = pick("按钮点击", "Button clicks"), WHY = pick("失败", "failed");
const MAIL = pick("邮件", "email"), WECOM = pick("企业微信", "WeCom"), DINGTALK = pick("钉钉", "DingTalk");
const SAYS = { heading: pick("提醒记录", after ? "Alerts" : "Alerts sent"), none: pick("暂无", "None yet"), nobody: pick("还没有人打开过", "Nobody has opened it yet") };
const TARGET = "where-it-went", OTHER = "an old text";
/** What is stored, and its line before and after. */
const MADE: [kind: string, channel: string, status: "sent" | "failed" | "skipped", error: string | null, before: string, after: string][] = [
  ["first_open", "email", "sent", null, `${OPEN} · email`, `${OPEN} · ${MAIL}`],
  ["first_open", "wecom", "failed", "errcode 93000", `${OPEN} · wecom · ${WHY}: errcode 93000`, `${OPEN} · ${WECOM} · ${GONE}`],
  ["click", "dingtalk", "failed", "errcode 310000", `${CLICK} · dingtalk · ${WHY}: ${REFUSED_BEFORE}`, `${CLICK} · ${DINGTALK} · ${REFUSED}`],
  ["first_open", "email", "failed", "HTTP 429 daily_quota_exceeded", `${OPEN} · email · ${WHY}: HTTP 429 daily_quota_exceeded`, `${OPEN} · ${MAIL} · ${NOT_SENT}`],
  ["first_open", "email", "failed", "timed out", `${OPEN} · email · ${WHY}: timed out`, `${OPEN} · ${MAIL} · ${MAYBE}`],
  ["click", "-", "skipped", "too-many", `${CLICK} · - · ${pick("一小时内提醒太多，没有发送", "Not sent: too many alerts within an hour")}`, `${CLICK} · ${pick("一小时内提醒太多，没有发送", "Not sent: too many alerts within an hour")}`],
  ["repeat_open", "-", "skipped", "merged", `${AGAIN} · - · ${pick("已合并", "merged")}`, `${AGAIN} · ${pick("刚提醒过，没有再发", "Not sent again: you were alerted a short while ago")}`],
  ["first_open", "dingtalk", "failed", "errcode 300001", `${OPEN} · dingtalk · ${WHY}: errcode 300001`, `${OPEN} · ${DINGTALK} · ${FAILED}`],
  ["first_open", "wecom", "failed", OTHER, `${OPEN} · wecom · ${FAILED}`, `${OPEN} · ${WECOM} · ${FAILED}`],
];
const REAL = after ? `${OPEN} · ${MAIL} · ${FAILED}` : `${OPEN} · email · ${WHY}: HTTP 422 validation_error`;
const LINES = [REAL, ...MADE.map((m) => m[after ? 5 : 4])];
/** What may never be read, nor be in what the server sends. */
const CODES = /HTTP [0-9]|errcode|too-many|timed out|validation_error|quota_exceeded/;

let ran = 0, passed = 0;
const expected = 9 * 2 + 9;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 1500)); };
const note = (what: string) => console.log(`note ${part}: ${what}`);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Made-up people: the author, whose address the mail stand-in takes nothing for, a colleague who may edit, one who may only look, and someone of another company.
const id = (what: string) => `${part}-${what}`;
await db.insert(users).values(["refused", "editor", "viewer", "keeper", "other"].map((who) => ({ id: id(who), email: `${who}-${part}@example.com`, name: who, lang, emailVerified: new Date() })));
const [org] = await db.insert(orgs).values(["kaiyue", "borealis"].map((name) => ({ id: id(name), slug: id(name), name: `${name} ${part}` }))).returning();
await db.insert(members).values([...["refused", "editor", "viewer", "keeper"].map((who) => ({ orgId: org.id, userId: id(who), role: "rep" as const })), { orgId: id("borealis"), userId: id("other"), role: "admin" as const }]);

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
  check(`${kind}: the author reads what became of each alert, newest first`, same(await lines(author), LINES), [await lines(author), await text(author)]);
  check(`${kind}: the panel fits`, await fits(author));
  check(`${kind}: ${after ? "no code is" : "codes are"} sent to the browser, and neither where it went nor another reason`, author.sent.includes(deck.title) && CODES.test(author.sent) === !after && !author.sent.includes(TARGET) && !author.sent.includes(OTHER), author.sent.match(CODES));
  await shot(`${kind}-author`, author);
  await author.close();

  const editor = await open(path, "editor");
  check(`${kind}: a colleague who may edit reads the same`, same(await lines(editor), LINES), await lines(editor));
  await editor.close();

  const viewer = await open(path, "viewer");
  const seen = await text(viewer);
  check(`${kind}: a colleague who may only look opens it and gets no record`, viewer.status === 200 && seen.includes(deck.title) && !seen.includes(SAYS.heading) && !CODES.test(viewer.sent + seen), [viewer.status, seen]);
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
  check(`${kind}: opened with no alert, it says there is none`, says === `${SAYS.heading} ${SAYS.none}`, says);
  await shot(`${kind}-none`, opened);
  await opened.close();
}

/** The account page of someone with robots of their own, which answer as their made-up keys say. */
async function settings() {
  const ACCOUNT = "/settings/account", at = { wecom: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=", dingtalk: "https://oapi.dingtalk.com/robot/send?access_token=" };
  const robots: [type: "wecom" | "dingtalk", key: string, before: string, after: string][] = [
    ["dingtalk", "errcode-310000", REFUSED_BEFORE, REFUSED],
    ["wecom", "errcode-93000", `${FAILED}: errcode 93000`, GONE],
    ["wecom", "http-404", `${FAILED}: HTTP 404`, FAILED],
    ["wecom", "http-502", UNSURE, UNSURE],
  ];
  await db.insert(notifyChannels).values(robots.map(([type, key]) => ({ id: id(key), orgId: org.id, userId: id("keeper"), type, config: { webhook: at[type] + key } })));
  const note = async (w: Window) => ((await w.page.locator("p.note, p.note-warn").allInnerTexts()) as string[]).map((x) => x.trim()).join(" | ");
  const wide = (w: Window) => w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) as Promise<boolean>;
  const w = await open(ACCOUNT, "keeper");
  let fit = true;
  for (const [, key, before, now] of robots) {
    const from = w.page.url();
    await w.page.locator("form", { has: w.page.locator(`input[name=channelId][value="${id(key)}"]`) }).first().locator("button[type=submit]").click();
    await w.page.waitForURL((u: URL) => u.href !== from && /[?](test|error)=/.test(u.href));
    const want = after ? now : before;
    await w.page.getByText(want, { exact: true }).first().waitFor({ timeout: 10_000 }).catch(() => {});
    check(`account: the test message of a robot that answers ${key.replace("-", " ")}`, await note(w) === want && CODES.test(decodeURIComponent(w.page.url())) === (!after && !["errcode-310000", "http-502"].includes(key)), [await note(w), w.page.url()]);
    fit &&= await wide(w);
    await w.page.evaluate(() => scrollTo(0, 0));
    await shot(`account-${key}`, w);
  }
  check("account: the page fits the window each time", fit);
  await w.close();
  for (const [query, before, now] of [["test=HTTP%20404", `${FAILED}: HTTP 404`, FAILED], ["test=errcode%2093000", `${FAILED}: errcode 93000`, FAILED], ["error=robot.refused", REFUSED_BEFORE, REFUSED], ["test=call%200800", "", ""]]) {
    const old = await open(`${ACCOUNT}?${query}`, "keeper"), said = await note(old);
    check(`account: an address with ${decodeURIComponent(query)}`, old.status === 200 && said === (after ? now : before) && !(await text(old)).includes("0800"), [old.status, said]);
    await old.close();
  }
}

await Promise.all((["page", "slides", "account"] as const).map((what) => (what === "account" ? settings() : walk(what)).catch((e) => console.log(`FAIL ${part}: ${what} broke off`, String((e as Error).stack ?? e).slice(0, 900)))));
await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
