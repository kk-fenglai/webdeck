// What the record of alerts says about one that did not go out: words an author understands, and never a code. The account page says the same after a test message.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, mock } from "node:test";
import assert from "node:assert/strict";
import { decodeEntities } from "@webdeck/deck";
import { linkAlerts } from "./analytics";
import { db } from "./db";
import { decks, deckVersions, members, notifications, notifyChannels, orgs, publications, users, visitors, visits } from "./db/schema";
import { errorInUrl, sentence } from "./i18n/errors";
import { translate, type Lang } from "./i18n/core";
import { markup } from "./test-markup";
import { testNote } from "./webhook";

before(async () => {
  await migrated();
  await db.insert(users).values({ id: "lin", email: "lin@example.com", name: "Lin" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values({ orgId: "org", userId: "lin", role: "admin" });
});

type Alert = [channel: string, error: string | null, status?: "sent" | "failed" | "skipped"];

/** A link that was opened once, and what "谁看了" shows of it. */
async function opened(kind: "slides" | "page") {
  const { AnalyticsPanel } = await import("../app/(studio)/slides/[id]/analytics-panel");
  const { PageAnalyticsPanel } = await import("../app/(studio)/pages/[id]/analytics-panel");
  const [deck] = await db.insert(decks).values({ orgId: "org", ownerId: "lin", kind, title: "Quote", lang: "en", theme: "vault", markdown: "# One" }).returning();
  const [version] = await db.insert(deckVersions).values({ deckId: deck.id, version: 1, markdown: "# One", html: "", slides: 1, slideTitles: ["One"], createdBy: "lin" }).returning();
  const [pub] = await db.insert(publications).values({ deckId: deck.id, orgId: "org", slug: crypto.randomUUID(), versionId: version.id, version: 1 }).returning();
  const [visitor] = await db.insert(visitors).values({ publicationId: pub.id, vid: crypto.randomUUID() }).returning();
  const [visit] = await db.insert(visits).values({ id: crypto.randomUUID(), publicationId: pub.id, visitorId: visitor.id, version: 1 }).returning();
  const panel = () => (kind === "page" ? PageAnalyticsPanel({ pub }) : AnalyticsPanel({ deck, pub, slideTitles: ["One"] }));
  return { pub, visitor, visit, html: async (lang: Lang) => (await actAs("lin", async () => markup(await panel()), { cookies: { lang } })).value! };
}

/** The page about a link with these alerts, and what is read from the database for it. */
async function page(kind: "slides" | "page", lang: Lang, alerts: Alert[]) {
  const { pub, visitor, visit, html } = await opened(kind);
  const now = Date.now();
  await db.insert(notifications).values(alerts.map(([channel, error, status = "failed"], i) => ({ orgId: "org", publicationId: pub.id, visitorId: visitor.id, visitId: visit.id, kind: "first_open", channel, status, error, createdAt: new Date(now - i * 1000) })));
  return { html: await html(lang), read: await linkAlerts(pub.id) };
}

const linesOf = (html: string) => [...html.matchAll(/<li class="flex justify-between gap-3"><span[^>]*>(.*?)<\/span>/g)].map((m) => decodeEntities(m[1]));

/** Their lines in the record, which are the same for slides and for a free page. It shows 20 at a time. */
async function recorded(lang: Lang, ...alerts: Alert[]) {
  const lines: string[] = [];
  for (let i = 0; i < alerts.length; i += 20) {
    const [slides, free] = [await page("slides", lang, alerts.slice(i, i + 20)), await page("page", lang, alerts.slice(i, i + 20))].map((p) => linesOf(p.html));
    assert.deepEqual(free, slides, "a free page says the same");
    lines.push(...slides);
  }
  return lines;
}

/** What the account page says after a test message that the service answered like this. */
async function tested(type: "wecom" | "dingtalk", answer: () => Response, lang: Lang) {
  const { testChannel } = await import("../app/(admin)/settings/actions");
  const webhook = { wecom: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=1", dingtalk: "https://oapi.dingtalk.com/robot/send?access_token=1" }[type];
  await db.insert(notifyChannels).values({ id: type, orgId: "org", userId: "lin", type, config: { webhook } }).onConflictDoNothing();
  const fetched = mock.method(globalThis, "fetch", async () => answer());
  try {
    const { to } = await actAs("lin", () => testChannel("org", form({ channelId: type })));
    assert.doesNotMatch(to!.search, CODE);
    const error = errorInUrl(to!.searchParams.get("error") ?? undefined);
    return error ? sentence(lang, error) : testNote(to!.searchParams.get("test") ?? undefined, lang, (zh) => translate(lang, zh));
  } finally { fetched.mock.restore(); }
}

const CODE = /HTTP|errcode|[0-9]{3}|[a-z]_[a-z]|no%20|no connection|no answer|timed out|unknown/;
/** The words as they were settled. */
const SAYS = {
  gone: ["这个群机器人不能用了。请添加它的人或管理员在群里新建一个，再到「个人账号」换掉旧的", "This group bot no longer works. Whoever added it, or an admin, can create a new one in the group and replace the old one under My account"],
  refused: ["钉钉拒收了。请在钉钉把这个机器人的安全设置改成只选「自定义关键词」，填 Allpage", "DingTalk refused it. In DingTalk, set this bot's security to “custom keyword” only and enter Allpage"],
  notSent: ["没有发出去，你不用处理", "Not sent. Nothing you need to do"],
  unsure: ["不确定有没有送到，你不用处理", "We can't tell whether it arrived. Nothing you need to do"],
  failed: ["发送失败", "Send failed"],
  tooMany: ["一小时内提醒太多，没有发送", "Not sent: too many alerts within an hour"],
  merged: ["刚提醒过，没有再发", "Not sent again: you were alerted a short while ago"],
};
const NAMES: Record<string, string[]> = { email: ["邮件", "email"], wecom: ["企业微信", "WeCom"], dingtalk: ["钉钉", "DingTalk"] };
const codes = (channel: string, ...errcodes: (number | "?")[]) => errcodes.map((c): Alert => [channel, `errcode ${c}`]);
const mails = (...answers: string[]) => answers.map((a): Alert => ["email", `HTTP ${a}`]);
const both = (...errors: string[]) => ["email", "wecom", "dingtalk"].flatMap((channel) => errors.map((e): Alert => [channel, e]));

/** What each reason says. "failed" is for every one whose meaning is not settled. */
const REASONS: [keyof typeof SAYS, Alert[]][] = [
  ["gone", [["wecom", "robot.address"], ["dingtalk", "robot.address"], ...codes("wecom", 93000, 93004, 93008), ...codes("dingtalk", 400013, 400101, 400102, 400106)]],
  ["refused", codes("dingtalk", 310000)],
  ["notSent", [["email", "not configured"], ...codes("wecom", -1, 45009, 45033), ...codes("dingtalk", -1, 410100),
    ...both(...["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "ERR_INVALID_URL"].map((c) => `no connection (${c})`)),
    ...mails("401 missing_api_key", "403 invalid_api_key", "401 restricted_api_key", "403 suspended_api_key", "429 daily_quota_exceeded", "429 monthly_quota_exceeded", "429 rate_limit_exceeded", "422 invalid_from_address")]],
  ["unsure", [["-", "not finished"], ...both("timed out", "no answer", "no connection", "no connection (ERR_TLS_CERT_ALTNAME_INVALID)", "HTTP 500", "HTTP 503"), ...mails("500 application_error", "500 internal_server_error")]],
  ["failed", [...codes("wecom", 310000, 400102, 40058, "?"), ...codes("dingtalk", 300001, 430101, 93000, 45009, "?"), ["wecom", "HTTP 404"], ["dingtalk", "HTTP 307"], ["wecom", "unknown"], ["email", null],
    // whose fault it is cannot be told: the reader's address, or the site
    ...mails("422", "403", "422 validation_error", "403 validation_error", "401 validation_error", "422 invalid_parameter", "422 missing_required_field", "404 not_found", "451 security_error", "400 a_new_name", "422 constructor")]],
  ["tooMany", [["-", "too-many", "skipped"]]],
  ["merged", [["-", "merged", "skipped"]]],
];

for (const [says, alerts] of REASONS) test(`the record in both languages: ${says}`, async () => {
  for (const [i, lang] of (["zh", "en"] as const).entries()) {
    const lines = await recorded(lang, ...alerts);
    assert.deepEqual(lines, alerts.map(([channel]) => [["首次打开", "First open"][i], NAMES[channel]?.[i], SAYS[says][i]].filter(Boolean).join(" · ")));
    for (const line of lines) assert.doesNotMatch(line, CODE);
  }
});

test("only a known reason is shown; any other reads as not sent, and stays on the server", async () => {
  const other = "refused by https://robot.example.com/hello";
  const alerts = [other, `HTTP 404 ${other}`, `errcode 1\n${other}`, `no connection (${other})`, "errcode hello", "HTTP 404 hello.example.com", ""].map((error): Alert => ["wecom", error]);
  for (const kind of ["slides", "page"] as const) {
    const { html, read } = await page(kind, "zh", alerts);
    assert.doesNotMatch(html + JSON.stringify(read), /hello|example\.com/, kind);
    assert.deepEqual(Object.keys(read[0]).sort(), ["channel", "createdAt", "error", "id", "kind", "status"]);
    assert.deepEqual(linesOf(html), alerts.map(() => "首次打开 · 企业微信 · 发送失败"));
  }
});

test("a test message says the same of a robot that has to be changed, and of any other reason only that it failed", async () => {
  const errcode = (n: number) => () => Response.json({ errcode: n });
  const answers: ["wecom" | "dingtalk", () => Response, string[]][] = [
    ["dingtalk", errcode(310000), SAYS.refused], ["dingtalk", errcode(400102), SAYS.gone], ["wecom", errcode(93000), SAYS.gone],
    ["wecom", errcode(45009), SAYS.failed], ["dingtalk", errcode(300001), SAYS.failed], ["wecom", () => new Response("", { status: 404 }), SAYS.failed],
    ["wecom", () => new Response("", { status: 502 }), ["不确定有没有发到群里，请先去群里看看。", "We can't tell whether the message reached the group. Check the group first."]],
  ];
  for (const [type, answer, words] of answers) assert.deepEqual([await tested(type, answer, "zh"), await tested(type, answer, "en")], words);
});

test("slides and free pages show an alert that was sent, and say so when there is none", async () => {
  assert.deepEqual(await recorded("zh", ["email", null, "sent"], ["dingtalk", null, "sent"]), ["首次打开 · 邮件", "首次打开 · 钉钉"]);
  for (const kind of ["slides", "page"] as const) {
    const { html } = await opened(kind);
    assert.match(await html("zh"), /提醒记录<\/div><p[^>]*>暂无<\/p>/, kind);
    assert.match(await html("en"), /Alerts<\/div><p[^>]*>None yet<\/p>/, kind);
  }
});

test("the words name what the pages in both languages call it", () => {
  for (const [i, lang] of (["zh", "en"] as const).entries()) assert.ok(SAYS.gone[i].includes(translate(lang, "个人账号")), lang);
});
