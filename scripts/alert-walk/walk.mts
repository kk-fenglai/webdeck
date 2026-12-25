import { existsSync, readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { encode } from "next-auth/jwt";
import { chromium, type Page } from "playwright-core";
import { db } from "../../apps/web/lib/db";
import { decks, members, notifications, notifyChannels, orgs, users } from "../../apps/web/lib/db/schema";
import { publishDeck } from "../../apps/web/lib/publish";

const side = process.env.SIDE!, after = side === "after", SITE = "http://localhost:3000", COOKIE = "authjs.session-token";
let ran = 0, passed = 0;
const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(ok ? "ok" : "FAIL", `${side} ${name}`, JSON.stringify(more)); };
const REASON = {
  zh: "没有发送：钉钉机器人的安全设置拒收了这条消息。请到钉钉打开这个机器人的设置，安全设置只选「自定义关键词」，填 Allpage，保存后到「个人账号」的「我的提醒」里点「测试」",
  en: "Not sent: the DingTalk bot's security settings refused this message. Open the bot's settings in DingTalk, choose only “custom keyword” under security, enter Allpage, save, then click Test under “My alerts” in My account",
};
const LOGIN = {
  zh: "发出去的方案，终于有回音了。客户一打开，你就知道他停在哪一页。",
  en: "Proposals you send finally talk back. The moment a buyer opens it, you know which page they're on.",
};

await db.insert(users).values([{ id: "lin", email: "lin@example.com", name: "Lin Wei" }, { id: "wei", email: "wei@example.com", name: "Lin Wei" }]);
await db.insert(orgs).values([{ id: "company", name: "Kaiyue", slug: "kaiyue" }, { id: "own", name: "Allpage 用户", slug: "own", settings: { repeatNotifyMinutes: 60, defaultLang: "en", defaultTheme: "vault", personalOf: "wei" } as never }]);
await db.insert(members).values([{ orgId: "company", userId: "lin", role: "admin" }, { orgId: "own", userId: "wei", role: "admin" }]);
await db.insert(notifyChannels).values({ id: "robot", orgId: "company", userId: "lin", type: "dingtalk", config: { webhook: "https://oapi.dingtalk.com/robot/send?access_token=1" } });
const [deck] = await db.insert(decks).values({ orgId: "company", ownerId: "lin", kind: "slides", title: "Trail500", lang: "en", theme: "vault", markdown: "# Trail500\n\nWe ship to Germany in 45 days." }).returning();
const [org] = await db.select().from(orgs).where(eq(orgs.id, "company"));
const pub = await publishDeck(deck, org, "lin");

const browser = await chromium.launch();
type Lang = "zh" | "en"; type View = "desktop" | "phone";
async function open(lang: Lang, view: View, who?: string) {
  const context = await browser.newContext({ viewport: view === "phone" ? { width: 390, height: 844 } : { width: 1366, height: 900 }, deviceScaleFactor: view === "phone" ? 2 : 1, reducedMotion: "reduce", locale: lang === "zh" ? "zh-CN" : "en-GB" });
  const cookies = [["lang", lang], ["tz", "UTC"]];
  if (who) cookies.push([COOKIE, await encode({ token: { sub: who, sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE })]);
  await context.addCookies(cookies.map(([name, value]) => ({ name, value, url: SITE })));
  return context.newPage();
}
const shot = async (name: string, page: Page, fullPage = false) => {
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await page.waitForTimeout(400);
  const jpg = await page.screenshot({ type: "jpeg", quality: 80, fullPage });
  jpg.toString("base64").match(/.{1,4000}/g)!.forEach((d, i) => console.log(`SHOT ${name}-${side} ${i} ${d}`));
};
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

// a buyer opens the link, and the alert of it is refused
const buyer = await open("en", "phone");
await buyer.goto(`${SITE}/p/${pub.slug}`);
let alerts: { channel: string; error: string | null }[] = [];
for (let n = 0; n < 60 && !(alerts = await db.select().from(notifications)).some((a) => a.channel === "dingtalk"); n++) await buyer.waitForTimeout(500);
check("the alert is in the record as refused", alerts.some((a) => a.channel === "dingtalk" && a.error === "errcode 310000"), alerts.map((a) => [a.channel, a.error]));
await buyer.context().close();

for (const lang of ["zh", "en"] as const) for (const view of ["desktop", "phone"] as const) {
  const name = `${view}-${lang}`;
  const page = await open(lang, view, "lin");
  await page.goto(`${SITE}/slides/${deck.id}?tab=analytics`, { waitUntil: "networkidle" });
  const line = page.locator("li", { hasText: "dingtalk" });
  if (view === "phone" && !(await line.isVisible())) await page.locator("header button[aria-expanded]").last().click();
  await line.scrollIntoViewIfNeeded();
  const said = await line.innerText();
  check(`${name}: the record ${after ? "says why" : "gives the code"}`, said.includes(after ? REASON[lang] : "errcode 310000"), said);
  const box = await line.evaluate((li) => { const panel = li.closest("aside")!.getBoundingClientRect(), b = li.getBoundingClientRect(); return [b.left >= panel.left, b.right <= panel.right + 1, li.scrollWidth <= li.clientWidth + 1]; });
  check(`${name}: the line stays in its panel`, box.every(Boolean), box);
  await shot(`record-${name}`, page);

  await page.goto(`${SITE}/settings/account`, { waitUntil: "networkidle" });
  await page.locator("form", { has: page.locator('input[name=channelId][value=robot]') }).first().locator("button[type=submit]").click();
  await page.waitForURL(/error=/);
  const note = page.getByText(lang === "zh" ? "没有发送：钉钉" : "Not sent: the DingTalk").first();
  const text = await note.innerText();
  check(`${name}: the account page ${after ? "has the same words" : "has its earlier words"}`, text.includes(REASON[lang]) === after, text);
  check(`${name}: the account page fits the window`, await fits(page));
  await note.scrollIntoViewIfNeeded();
  await shot(`settings-${name}`, page);
  await page.context().close();

  const visitor = await open(lang, view);
  await visitor.goto(`${SITE}/login`, { waitUntil: "networkidle" });
  const body = await visitor.locator("main").innerText();
  check(`${name}: the sentences on the sign-in page`, body.includes(LOGIN[lang]) === (after || lang === "zh"), body.split("\n").filter((l) => /talk back|回音/.test(l)));
  await shot(`login-${name}`, visitor);
  await visitor.context().close();
}

const sent = () => (existsSync(process.env.SENT!) ? readFileSync(process.env.SENT!, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []).filter((m) => String(m.to).startsWith("guest"));
for (const [who, kind] of [["lin", "named"], ["wei", "unnamed"]] as const) {
  const page = await open("zh", "desktop", who), before = sent().length;
  await page.goto(`${SITE}/settings`, { waitUntil: "networkidle" });
  const form = page.locator("form", { has: page.locator('select[name=role]') }).filter({ has: page.locator("input[name=email]") });
  await form.locator("input[name=email]").fill(`guest-${kind}@example.com`);
  await form.locator("button[type=submit]").click();
  await page.waitForURL(/saved=invite/);
  const mail = sent().at(-1);
  const wanted = kind === "named" ? ["Lin Wei 邀请你加入 Kaiyue 的 Allpage", "加入 Kaiyue"] : after ? ["Lin Wei 邀请你加入 Allpage", "加入 Allpage"] : ["Lin Wei 邀请你加入 Allpage 用户 的 Allpage", "加入 Allpage 用户"];
  const got = [mail.subject, mail.html.match(/<h2[^>]*>([^<]*)</)[1], mail.text.split("：")[0]];
  check(`the invitation of a space that is ${kind}`, sent().length === before + 1 && JSON.stringify(got) === JSON.stringify([...wanted, wanted[1]]), got);
  await page.setContent(`<body style="margin:0;background:#fff"><p style="font:600 18px sans-serif;margin:16px 24px;border-bottom:1px solid #ddd;padding-bottom:12px">${mail.subject}</p>${mail.html}</body>`);
  await page.setViewportSize({ width: 640, height: 420 });
  await shot(`mail-${kind}`, page);
  await page.context().close();
}
await browser.close();
console.log(`walk ${side}: expected 23, ran ${ran}, passed ${passed}`);
process.exit(ran === 23 && passed === 23 ? 0 : 1);
