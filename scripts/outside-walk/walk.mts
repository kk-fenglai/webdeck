// Temporary: fix/outside-input in a real browser, against a production build. Mails and group messages go to fake.mjs on this machine.
//   walk.mts desktop | phone zh | en
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { notifications, notifyChannels } from "../../apps/web/lib/db/schema";
import { translate } from "../../apps/web/lib/i18n/core";
import { MADE_OF_MARKS, OUTSIDE, SHORT, SITE, wrongInMail, wrongInMessage, type Sent } from "./judge.mts";
import { address, PASSWORD, seed, type Company } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const view = process.argv[2] as "desktop" | "phone", lang = process.argv[3] as "zh" | "en", part = `${view}-${lang}`;
const [width, height] = { desktop: [1366, 900], phone: [390, 844] }[view];

// The sentences as they were settled, not taken from the site's own list.
const SAYS = {
  wecom: { zh: "没有添加：这不是企业微信群机器人的地址。正确的地址以 https://qyapi.weixin.qq.com/ 开头。", en: "Not added: this is not the address of a WeCom group bot. The right one starts with https://qyapi.weixin.qq.com/." },
  dingtalk: { zh: "没有添加：这不是钉钉群机器人的地址。正确的地址以 https://oapi.dingtalk.com/ 开头。", en: "Not added: this is not the address of a DingTalk group bot. The right one starts with https://oapi.dingtalk.com/." },
  old: { zh: "没有发送：这个机器人的地址不是企业微信或钉钉的官方地址，或者类型选错了。", en: "Not sent: this bot's address is not an official WeCom or DingTalk address, or the wrong type was chosen." },
};

let expected = 0, ran = 0, passed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
const until = async (ok: () => Promise<boolean> | boolean, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
/** `checks` parts of the walk; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = async (name: string, checks: number, run: () => Promise<void>) => {
  expected += checks;
  const before = ran;
  try { await run(); } catch (e) { console.log(`FAIL ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900)); }
  if (ran - before !== checks) console.log(`FAIL ${name}: ${checks} checks expected, ${ran - before} ran`);
};
const shot = async (name: string, page: any) => appendFileSync(`${process.env.SHOTS}.${part}`, (await page.screenshot({ type: "jpeg", quality: 40 })).toString("base64").match(/.{1,4000}/g)!.map((d: string, i: number) => `SHOT ${name} ${i} ${d}\n`).join(""));

const everything = (): Sent[] => existsSync(process.env.SENT!) ? readFileSync(process.env.SENT!, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const mailsTo = (to: string) => everything().filter((s) => s.host === "api.resend.com" && [s.body.to].flat().includes(to)).map((s) => s.body as { subject: string; html: string; text: string });
const messagesTo = (key: string) => everything().filter((s) => s.path.endsWith(`KEY-${key}`));

const asked: string[] = [];
async function open(browser: any, c: Company, userId?: string) {
  const context = await browser.newContext({ viewport: { width, height }, timezoneId: "Asia/Shanghai", locale: c.lang === "en" ? "en-GB" : "zh-CN" });
  const cookies = [["lang", c.lang], ["tz", "Asia/Shanghai"], ...(userId ? [["authjs.session-token", await encode({ token: { sub: userId }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })]] : [])];
  await context.addCookies(cookies.map(([name, value]) => ({ name, value, url: SITE })));
  await context.route((u: URL) => u.hostname === "outside.example.com", (route: any) => { asked.push(route.request().url()); return route.abort(); });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const text = () => page.locator("body").innerText().catch(() => "") as Promise<string>;
  return {
    context, page, text,
    t: (zh: string, more?: Record<string, string | number>) => translate(c.lang, zh, more),
    go: async (path: string) => { await page.goto(SITE + path, { waitUntil: "load", timeout: 60_000 }); await page.waitForLoadState("networkidle").catch(() => {}); },
    shows: (what: string) => until(async () => (await text()).toLowerCase().includes(what.toLowerCase())),
    robot: (id: string) => page.locator(`form:has(input[name=channelId][value="${id}"])`),
  };
}

const robotsOf = (c: Company) => db.select().from(notifyChannels).where(eq(notifyChannels.orgId, c.org));

/** Adding robots, one stored before with an address no longer taken, and who may test and delete them. */
async function robots(browser: any, c: Company) {
  await step(`${c.id}: adding a robot`, 8, async () => {
    const w = await open(browser, c, c.boss.id), dialog = w.page.locator("dialog[open]"), before = (await robotsOf(c)).length;
    const add = async (type: "wecom" | "dingtalk", webhook: string) => {
      if (!await dialog.count()) await w.page.getByRole("button", { name: w.t("添加"), exact: true }).click();
      await dialog.locator("select[name=type]").selectOption(type);
      await dialog.locator("input[name=webhook]").fill(webhook);
      await dialog.locator("button[type=submit]").click();
    };
    const told = (what: string) => until(async () => (await dialog.innerText().catch(() => "")).includes(what), 10_000);
    await w.go("/settings/account");
    await add("wecom", "https://example.com/x");
    check(`${c.id}: another site's address: the dialog says why`, await told(SAYS.wecom[c.lang]), await w.text());
    await shot(`${c.id}-wrong-wecom`, w.page);
    await add("dingtalk", address.wecom(`${c.id}-swapped`));
    check(`${c.id}: WeCom's address for DingTalk: the dialog says why`, await told(SAYS.dingtalk[c.lang]), await w.text());
    check(`${c.id}: and the type is still DingTalk`, await dialog.locator("select[name=type]").inputValue() === "dingtalk");
    await shot(`${c.id}-wrong-dingtalk`, w.page);
    check(`${c.id}: neither was stored, and the page's address holds no robot's`, (await robotsOf(c)).length === before && !/KEY|example\.com/.test(w.page.url()), w.page.url());
    for (const type of ["dingtalk", "wecom"] as const) {
      const webhook = address[type](`${c.id}-new`);
      await add(type, webhook);
      check(`${c.id}: the right address for ${type} is stored`, await until(async () => (await robotsOf(c)).some((r) => r.type === type && r.config.webhook === webhook && r.userId === c.boss.id)));
      check(`${c.id}: then the dialog is gone and the page says so (${type})`, await w.shows(w.t("已保存。")) && await until(async () => !await dialog.count(), 5_000), await w.text());
    }
    await shot(`${c.id}-added`, w.page);
    await w.context.close();
  });

  await step(`${c.id}: a robot stored before`, 4, async () => {
    const w = await open(browser, c, c.rep.id);
    await w.go("/settings/account");
    const row = w.robot(c.robots.old).first().locator("xpath=ancestor::div[2]");
    check(`${c.id}: the list says why it gets nothing`, (await row.innerText()).includes(SAYS.old[c.lang]), await row.innerText());
    await shot(`${c.id}-old-in-list`, w.page);
    await w.robot(c.robots.old).first().locator("button").click();
    await w.page.waitForURL(/error=/);
    check(`${c.id}: so does a test`, await until(async () => (await w.page.locator(".note-warn").first().innerText().catch(() => "")).includes(SAYS.old[c.lang])), await w.text());
    await shot(`${c.id}-old-tested`, w.page);
    check(`${c.id}: nothing was sent to it`, !everything().some((s) => s.path.includes(`KEY-${c.id}`) && s.host === "old.example.com"));
    check(`${c.id}: its address is as it was`, (await robotsOf(c)).find((r) => r.id === c.robots.old)?.config.webhook === address.old(c.id));
    await w.context.close();
  });

  await step(`${c.id}: a colleague`, 3, async () => {
    const w = await open(browser, c, c.rep.id);
    await w.go("/settings/account");
    const text = await w.text();
    check(`${c.id}: sees the company's robot without buttons`, text.includes(`${w.t("钉钉")} · ${w.t("全公司")}`) && await w.robot(c.robots.everyone).count() === 0, text);
    check(`${c.id}: has both buttons at their own`, await w.robot(c.robots.own).count() === 2);
    const boss = await open(browser, c, c.boss.id);
    await boss.go("/settings/account");
    check(`${c.id}: an admin has them at the company's`, await boss.robot(c.robots.everyone).count() === 2);
    await w.context.close();
    await boss.context.close();
  });

  await step(`${c.id}: test messages`, 5, async () => {
    const w = await open(browser, c, c.boss.id);
    for (const [key, id] of [["all", c.robots.everyone], ["rep", c.robots.own]] as const) {
      await w.go("/settings/account");
      await w.robot(id).first().locator("button").click();
      check(`${c.id}: the page says the test to ${key} was sent`, await w.shows(w.t("测试消息已发出，去群里看看。")), await w.text());
      const got = messagesTo(`${c.id}-${key}`), wrong = got.flatMap(wrongInMessage);
      check(`${c.id}: ${key} got one, with names as text`, got.length === 1 && !wrong.length, [wrong, got]);
    }
    await w.go("/settings/account");
    await w.robot(c.robots.redirects).first().locator("button").click();
    const said = await w.shows("HTTP 302");
    check(`${c.id}: an answer that points elsewhere is not followed`, said && messagesTo(`${c.id}-redirect`).length === 1 && !everything().some((s) => s.path.startsWith("/followed")), await w.text());
    await w.context.close();
  });
}

/** Every mail and message that carries what others typed, and the pages of the site that show it. */
async function words(browser: any, c: Company) {
  const mail = await browser.newContext({ viewport: { width, height } });
  /** Draws a mail in the browser and says what is wrong with it; gives the address its link has there. */
  const draw = async (name: string, m: { subject: string; html: string }, links: number, mark = true) => {
    const page = await mail.newPage();
    await page.route("**/*", (r: any) => r.abort());
    await page.setContent(m.html);
    const drawn = { text: await page.locator("body").innerText(), links: await page.evaluate("[...document.links].map((a) => a.href)"), tags: await page.evaluate(MADE_OF_MARKS) };
    await shot(`${c.id}-mail-${name}`, page);
    await page.close();
    return { wrong: wrongInMail(m, drawn, links, mark), link: drawn.links[0] as string, text: drawn.text };
  };
  const got = async (to: string, n = 1) => { await until(() => mailsTo(to).length >= n, 20_000); return mailsTo(to); };

  await step(`${c.id}: an invitation`, 2, async () => {
    const w = await open(browser, c, c.boss.id), to = `${c.id}-guest@example.com`;
    await w.go("/settings");
    await w.page.locator("form:has(input[name=email]) input[name=email]").fill(to);
    await w.page.locator("form:has(input[name=email]) button[type=submit]").click();
    const mails = await got(to), { wrong, link } = await draw("invitation", mails[0], 1);
    check(`${c.id}: one mail, with the company's and the sender's names as text`, mails.length === 1 && !wrong.length, [wrong, mails]);
    check(`${c.id}: its link is the invitation`, link.startsWith(`${SITE}/onboarding?invite=`), link);
    await w.context.close();
  });

  await step(`${c.id}: signing in by mail`, 2, async () => {
    const w = await open(browser, c);
    await w.go("/login?mode=link");
    await w.page.locator("input[name=email]").fill(c.boss.email);
    await w.page.locator("form button[type=submit]").click();
    const mails = await got(c.boss.email), { wrong, link } = await draw("sign-in", mails[0], 1, false);
    check(`${c.id}: one mail with one link to the site`, mails.length === 1 && !wrong.length, [wrong, mails]);
    await w.page.goto(link);
    check(`${c.id}: the link signs in`, await until(() => /\/home/.test(w.page.url())), w.page.url().replace(/token=[^&]+/, "token=…"));
    await w.context.close();
  });

  await step(`${c.id}: another sign-in address`, 3, async () => {
    const w = await open(browser, c, c.mover.id), next = `${c.id}-next@example.com`;
    await w.go("/settings/account");
    await w.page.locator(`xpath=//div[text()="${w.t("登录邮箱")}"]/ancestor::div[2]`).getByRole("button", { name: w.t("修改"), exact: true }).click();
    await w.page.locator("dialog[open] input[name=email]").fill(next);
    await w.page.locator("dialog[open] input[name=current]").fill(PASSWORD);
    await w.page.locator("dialog[open] button[type=submit]").click();
    const mails = await got(next), { wrong, link } = await draw("confirm-address", mails[0], 1);
    check(`${c.id}: the mail to confirm it has the name as text`, mails.length === 1 && !wrong.length, [wrong, mails]);
    await w.page.goto(link);
    check(`${c.id}: its link changes the address`, await w.shows(w.t("登录邮箱已修改。以后请用新邮箱登录。")), await w.text());
    const notices = await got(c.mover.email), notice = await draw("address-changed", notices[0], 0, false);
    check(`${c.id}: the old address is told, without a link`, notices.length === 1 && !notice.wrong.length && notice.text.includes(next), [notice, notices]);
    await w.context.close();
  });

  const all = `${c.id}-all`, own = `${c.id}-rep`;
  await step(`${c.id}: a reader opens the link`, 3, async () => {
    const before = [messagesTo(all).length, messagesTo(own).length], reader = await open(browser, c);
    await reader.go(`/p/${c.slides.slug}`);
    const mails = await got(c.rep.email), { wrong, link } = await draw("visit", mails[0], 1);
    check(`${c.id}: the owner gets one mail, with the customer and the title as text`, mails.length === 1 && !wrong.length, [wrong, mails]);
    check(`${c.id}: its link is the slides' readers`, link === `${SITE}/slides/${c.slides.id}?tab=analytics`, link);
    await until(() => messagesTo(all).length > before[0] && messagesTo(own).length > before[1]);
    const messages = [...messagesTo(all).slice(before[0]), ...messagesTo(own).slice(before[1])], bad = messages.flatMap(wrongInMessage);
    check(`${c.id}: DingTalk and WeCom get one message each`, messages.length === 2 && !bad.length, [bad, messages]);
    await reader.context.close();
  });

  await step(`${c.id}: a reader whose every detail is odd, and a button`, 3, async () => {
    const before = [messagesTo(all).length, messagesTo(own).length, mailsTo(c.rep.email).length];
    const answer = await fetch(`${SITE}/api/t`, {
      method: "POST", headers: { "content-type": "text/plain", "x-vercel-ip-country": SHORT, "x-vercel-ip-city": encodeURIComponent(OUTSIDE) },
      body: JSON.stringify({ slug: c.slides.slug, v: 1, vid: `${c.id}-odd`, sid: `${c.id}-odd`, src: SHORT, em: OUTSIDE, ev: [{ t: "open", ts: Date.now() }, { t: "click", ts: Date.now(), a: "quote_form" }] }),
    });
    const mails = (await got(c.rep.email, before[2] + 2)).slice(before[2]), wrong: string[] = [];
    for (const [i, m] of mails.entries()) wrong.push(...(await draw(`odd-reader-${i}`, m, 1)).wrong);
    check(`${c.id}: a mail for the visit and one for the button, all of it text`, answer.ok && mails.length === 2 && !wrong.length, [answer.status, wrong, mails]);
    check(`${c.id}: each detail has one line in the plain mail`, mails.every((m) => m.text.split("\n").length === 6), mails.map((m) => m.text));
    await until(() => messagesTo(all).length >= before[0] + 2 && messagesTo(own).length >= before[1] + 2);
    const messages = [...messagesTo(all).slice(before[0]), ...messagesTo(own).slice(before[1])], bad = messages.flatMap(wrongInMessage);
    check(`${c.id}: two messages to each group, all of it text`, messages.length === 4 && !bad.length, [bad, messages]);
    console.log(`     as sent: ${JSON.stringify(messages[0]?.body?.markdown?.text)}`);
  });

  await step(`${c.id}: records of the alerts`, 2, async () => {
    const records = () => db.select().from(notifications).where(eq(notifications.publicationId, c.slides.publicationId));
    await until(async () => (await records()).length >= 12);
    const rows = await records(), kept = [...new Set(rows.map((r) => `${r.channel} | ${r.target} | ${r.status} | ${r.error}`))].sort();
    check(`${c.id}: three alerts to four places, and only the old address failed`, rows.length === 12 && JSON.stringify(kept) === JSON.stringify([
      "dingtalk | dingtalk oapi.dingtalk.com | sent | null", `email | ${c.rep.email} | sent | null`, "wecom | wecom old.example.com | failed | robot.address", "wecom | wecom qyapi.weixin.qq.com | sent | null",
    ]), [rows.length, kept]);
    check(`${c.id}: none holds a robot's key`, !JSON.stringify(rows).includes("KEY"));
  });

  await step(`${c.id}: the site's own pages`, 6, async () => {
    const answered = await fetch(`${SITE}/p/${c.page.slug}/answers`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": c.id }, body: JSON.stringify({ name: SHORT, answers: { budget: ["low"] } }) });
    check(`${c.id}: a reader's answer is taken`, answered.ok, [answered.status, await answered.text()]);
    const w = await open(browser, c, c.rep.id);
    for (const [name, path, tools] of [["home", "/home"], ["settings", "/settings"], ["readers", `/slides/${c.slides.id}?tab=analytics`, true], ["answers", `/pages/${c.page.id}?tab=answers`, true]] as [string, string, boolean?][]) {
      await w.go(path);
      if (tools && view === "phone") await w.page.locator("header").getByRole("button", { name: w.t("工具"), exact: true }).click();
      const shown = await w.shows(SHORT), made = await w.page.evaluate(MADE_OF_MARKS) as string[];
      check(`${c.id}: ${name} shows what was typed as text`, shown && !made.length, [shown, made, await w.text()]);
      await shot(`${c.id}-${name}`, w.page);
      if (name === "readers") {
        check(`${c.id}: and says why the old robot got no alert`, await w.shows(SAYS.old[c.lang]), await w.text());
        await w.page.getByText(SAYS.old[c.lang]).first().scrollIntoViewIfNeeded();
        await shot(`${c.id}-alert-record`, w.page);
      }
    }
    await w.context.close();
  });
  await mail.close();
}

/** Proof that the judges see what they are there for. */
async function controls(browser: any) {
  await step("controls", 3, async () => {
    const page = await browser.newPage(), raw = `<div>${OUTSIDE}</div>`;
    await page.route("**/*", (r: any) => r.abort());
    await page.setContent(raw);
    const drawn = { text: await page.locator("body").innerText(), links: await page.evaluate("[...document.links].map((a) => a.href)"), tags: await page.evaluate(MADE_OF_MARKS) };
    check("controls: a mail put together as it was is refused", wrongInMail({ subject: OUTSIDE }, drawn, 0).length === 4 && drawn.tags.length >= 3, drawn);
    check("controls: so is a message", wrongInMessage({ host: "oapi.dingtalk.com", path: "", status: 200, errcode: 310000, body: { msgtype: "markdown", markdown: { title: OUTSIDE, text: OUTSIDE } } }).length >= 4);
    const answer = await (await fetch("https://oapi.dingtalk.com/robot/send?access_token=KEY-control", { method: "POST", body: JSON.stringify({ markdown: { text: "no such word" } }) })).json();
    check("controls: the stand-in for DingTalk refuses a message without the keyword", answer.errcode === 310000, answer);
    await page.close();
  });
}

for (const host of ["qyapi.weixin.qq.com", "oapi.dingtalk.com", "api.resend.com", "old.example.com"]) {
  const found = await lookup(host, { all: true });
  if (found.some((a) => a.address !== "127.0.0.1")) { console.log(`FAIL ${host} is not this machine: nothing was started`, found); process.exit(1); }
}
const browser = await web("playwright-core").chromium.launch();
await controls(browser);
const company = await seed(part, lang);
await robots(browser, company);
await words(browser, company);
await step("at the end", 2, async () => {
  check(`${part}: no page asked for an address someone typed`, asked.length === 0, asked);
  const log = readFileSync(process.env.SERVER_LOG!, "utf8");
  check(`${part}: the server's log holds no robot's key`, !log.includes("KEY-"), log.split("\n").filter((l) => l.includes("KEY-")).slice(0, 3));
});
await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
