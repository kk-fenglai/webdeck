// What the record of alerts says about a robot that got nothing: the same words as the account page after a test message.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, mock } from "node:test";
import assert from "node:assert/strict";
import { decodeEntities } from "@webdeck/deck";
import { MERGED, NOT_FINISHED, TOO_MANY } from "./alert-reasons";
import { linkAlerts } from "./analytics";
import { db } from "./db";
import { decks, deckVersions, members, notifications, notifyChannels, orgs, publications, users, visitors, visits } from "./db/schema";
import { errorInUrl, sentence } from "./i18n/errors";
import type { Lang } from "./i18n/core";
import { markup } from "./test-markup";
import { WRONG_ADDRESS } from "./webhook";

before(async () => {
  await migrated();
  await db.insert(users).values({ id: "lin", email: "lin@example.com", name: "Lin" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values({ orgId: "org", userId: "lin", role: "admin" });
});

type Alert = [channel: string, error: string | null, lang: Lang, status?: "sent" | "failed" | "skipped"];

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

/** The page about a link with one alert that ended like this, and what is read from the database for it. */
async function page(kind: "slides" | "page", ...[channel, error, lang, status = "failed"]: Alert) {
  const { pub, visitor, visit, html } = await opened(kind);
  await db.insert(notifications).values({ orgId: "org", publicationId: pub.id, visitorId: visitor.id, visitId: visit.id, kind: "first_open", channel, status, error });
  return { html: await html(lang), read: await linkAlerts(pub.id) };
}

const line = (html: string) => decodeEntities(html.match(/<li class="flex justify-between gap-3"><span[^>]*>(.*?)<\/span>/)?.[1] ?? "no line");

/** Its line in the record, which is the same for slides and for a free page. */
async function recorded(...alert: Alert) {
  const [slides, free] = [await page("slides", ...alert), await page("page", ...alert)].map((p) => line(p.html));
  assert.equal(free, slides, "a free page says the same");
  return slides;
}

/** What the account page says after a test message that DingTalk answered like this. */
async function tested(answer: object, lang: Lang) {
  const { testChannel } = await import("../app/(admin)/settings/actions");
  await db.insert(notifyChannels).values({ id: "d", orgId: "org", userId: "lin", type: "dingtalk", config: { webhook: "https://oapi.dingtalk.com/robot/send?access_token=1" } }).onConflictDoNothing();
  const fetched = mock.method(globalThis, "fetch", async () => Response.json(answer));
  try {
    const { to } = await actAs("lin", () => testChannel("org", form({ channelId: "d" })));
    return sentence(lang, errorInUrl(to!.searchParams.get("error")!)!);
  } finally { fetched.mock.restore(); }
}

test("an alert that DingTalk's security settings refused says why and where to change it, in the words of the test message", async () => {
  const zh = "没有发送：钉钉机器人的安全设置拒收了这条消息。请到钉钉打开这个机器人的设置，安全设置只选「自定义关键词」，填 Allpage，保存后到「个人账号」的「我的提醒」里点「测试」";
  const en = "Not sent: the DingTalk bot's security settings refused this message. Open the bot's settings in DingTalk, choose only “custom keyword” under security, enter Allpage, save, then click Test under “My alerts” in My account";
  assert.equal(await recorded("dingtalk", "errcode 310000", "zh"), `首次打开 · dingtalk · 失败: ${zh}`);
  assert.equal(await recorded("dingtalk", "errcode 310000", "en"), `First open · dingtalk · failed: ${en}`);
  assert.deepEqual([await tested({ errcode: 310000 }, "zh"), await tested({ errcode: 310000 }, "en")], [zh, en]);
});

test("an address that is not the service's own keeps its sentence, and every other reason its code", async () => {
  for (const channel of ["dingtalk", "wecom"]) assert.equal(await recorded(channel, "robot.address", "zh"), `首次打开 · ${channel} · 失败: ${sentence("zh", { code: "robot.address" })}`);
  for (const [channel, error] of [["wecom", "errcode 310000"], ["dingtalk", "errcode 300001"], ["dingtalk", "HTTP 404"], ["email", "HTTP 403"]])
    assert.equal(await recorded(channel, error, "zh"), `首次打开 · ${channel} · 失败: ${error}`);
  assert.equal(await recorded("-", "merged", "zh", "skipped"), "首次打开 · - · 已合并");
});

test("only a known reason is shown; any other reads as not sent, and stays on the server", async () => {
  const other = "refused by https://robot.example.com/hello";
  for (const error of [other, `HTTP 404 ${other}`, `errcode 1\n${other}`, `no connection (${other})`, "errcode hello", "HTTP 404 hello.example.com", ""]) {
    for (const kind of ["slides", "page"] as const) {
      const { html, read } = await page(kind, "wecom", error, "zh");
      assert.doesNotMatch(html + JSON.stringify(read), /hello|example\.com/, `${kind} ${error}`);
      assert.deepEqual(Object.keys(read[0]).sort(), ["channel", "createdAt", "error", "id", "kind", "status"]);
    }
    assert.equal(await recorded("wecom", error, "zh"), "首次打开 · wecom · 发送失败", error);
  }
  assert.equal(await recorded("wecom", other, "en"), "First open · wecom · Send failed");
});

test("every known reason is shown as before", async () => {
  const words = [TOO_MANY, MERGED, NOT_FINISHED, WRONG_ADDRESS, "not configured", "timed out", "no answer"];
  const codes = ["errcode -1", "errcode ?", "HTTP 502", "HTTP 403 validation_error", "no connection", "no connection (ECONNREFUSED)", "no connection (ERR_TLS_CERT_ALTNAME_INVALID)"];
  for (const error of [...words, ...codes]) {
    const shown = error === WRONG_ADDRESS ? sentence("zh", { code: error }) : error;
    assert.equal(await recorded("email", error, "zh"), `首次打开 · email · 失败: ${shown}`);
  }
  assert.equal(await recorded("-", "too-many", "zh", "skipped"), "首次打开 · - · 一小时内提醒太多，没有发送");
});

test("slides and free pages show an alert that was sent, and say so when there is none", async () => {
  assert.equal(await recorded("email", null, "zh", "sent"), "首次打开 · email");
  for (const kind of ["slides", "page"] as const) {
    const { html } = await opened(kind);
    assert.match(await html("zh"), /提醒记录<\/div><p[^>]*>暂无<\/p>/, kind);
    assert.match(await html("en"), /Alerts sent<\/div><p[^>]*>None yet<\/p>/, kind);
  }
});

test("the words name what the pages in both languages call it", async () => {
  const { translate } = await import("./i18n/core");
  for (const [lang, words] of [["zh", sentence("zh", { code: "robot.refused" })], ["en", sentence("en", { code: "robot.refused" })]] as const)
    for (const name of ["个人账号", "我的提醒", "测试"]) assert.ok(words.includes(translate(lang, name)), `${lang} ${name}`);
});
