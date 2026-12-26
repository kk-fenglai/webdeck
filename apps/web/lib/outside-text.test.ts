// What visitors and colleagues typed stays text in the mails and group messages Allpage sends, and alerts go to robots of
// WeCom and DingTalk alone. The site's own actions run against a real database; nothing is sent, fetch is replaced.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { newEmailChange } from "./account";
import { db } from "./db";
import { decks, deckVersions, members, notifications, notifyChannels, orgs, publications, users, visitors, visits } from "./db/schema";
import { errorInUrl, sentence } from "./i18n/errors";
import { hashUserPassword } from "./password";

process.env.RESEND_API_KEY = "fake";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
delete process.env.RESEND_BASE_URL;

const OUTSIDE = "<b>MARK</b> <a href=\"https://outside.example.com\">MARK</a>\r\n# **MARK** [MARK](https://outside.example.com) ![MARK](https://outside.example.com/a.png) <@all> @所有人 <font color=\"warning\">MARK</font> `MARK`";
const WECOM = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=SECRET-KEY";
const DINGTALK = "https://oapi.dingtalk.com/robot/send?access_token=SECRET-KEY";

let settings: typeof import("../app/(admin)/settings/actions");
let account: typeof import("../app/(admin)/settings/account/actions");
let confirm: typeof import("../app/api/account/confirm-email/route");
let notifyVisit: typeof import("./notify").notifyVisit;
before(async () => {
  await migrated();
  [settings, account, confirm, { notifyVisit }] = await Promise.all([import("../app/(admin)/settings/actions"), import("../app/(admin)/settings/account/actions"), import("../app/api/account/confirm-email/route"), import("./notify")]);
  await db.insert(users).values([{ id: "boss", email: "boss@example.com", name: OUTSIDE, passwordHash: await hashUserPassword("right-1234") }, { id: "rep", email: "rep@example.com" }, { id: "other", email: "other@example.com" }]);
  await db.insert(orgs).values({ id: "org", name: OUTSIDE, slug: "org" });
  await db.insert(members).values([{ orgId: "org", userId: "boss", role: "admin" }, { orgId: "org", userId: "rep", role: "rep" }, { orgId: "org", userId: "other", role: "rep" }]);
  await db.insert(decks).values({ id: "deck", orgId: "org", ownerId: "rep", title: OUTSIDE, customerName: OUTSIDE });
  await db.insert(deckVersions).values({ id: "ver", deckId: "deck", version: 1, markdown: "", html: "" });
  await db.insert(publications).values({ id: "pub", deckId: "deck", orgId: "org", slug: "s", versionId: "ver", version: 1 });
  await db.insert(visitors).values({ id: "vr", publicationId: "pub", vid: "device", email: OUTSIDE });
  await db.insert(visits).values({ id: "v", visitorId: "vr", publicationId: "pub", country: OUTSIDE, city: OUTSIDE, device: OUTSIDE, source: OUTSIDE });
});
beforeEach(async () => { await db.delete(notifyChannels); await db.delete(notifications); });

type Mail = { subject: string; html: string; text: string };
/** Runs `run` as this person: the mails and robot messages it led to, where it redirected, and what was logged. */
async function as(userId: string, run: () => Promise<unknown>, robotAnswers = () => Response.json({ errcode: 0 })) {
  const mails: Mail[] = [], robots: { url: string; body: string; redirect?: string }[] = [], lines: string[] = [];
  const spies = [
    mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
      if (String(url) === "https://api.resend.com/emails") { mails.push(JSON.parse(String(init?.body))); return Response.json({ id: "1" }); }
      robots.push({ url: String(url), body: String(init?.body), redirect: init?.redirect });
      return robotAnswers();
    }),
    ...(["error", "warn", "log", "info", "debug"] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { lines.push(format(...a)); })),
  ];
  try {
    const { to } = await actAs(userId, run);
    return { mails, robots, to, log: lines.join("\n") };
  } finally { spies.forEach((s) => s.mock.restore()); }
}
const visit = (kind: "first_open" | "click" = "first_open") => as("rep", () => notifyVisit({ publicationId: "pub", visitId: "v", visitorId: "vr", kind, action: OUTSIDE }));

function onlyText(mail: Mail, links: number) {
  assert.deepEqual([...mail.html.matchAll(/<a\b[^>]*/g)].map((m) => /^<a href="http:\/\/localhost:3000\/[^"<>]*" style="[^"]*"$/.test(m[0])), Array(links).fill(true), mail.html);
  assert.ok(mail.html.includes("&lt;b&gt;MARK&lt;/b&gt;"), mail.html);
  assert.doesNotMatch(mail.html, /<b>MARK|<font/);
  assert.doesNotMatch(mail.subject, /[\r\n]/);
}

test("an invitation shows the names of the company and of who invites as text", async () => {
  const { mails: [mail] } = await as("boss", () => settings.invite("org", form({ email: "guest@example.com" })));
  onlyText(mail, 1);
  assert.equal(mail.text.split("\n").length, 2); // the link, and until when and for whom it is
});

test("the mails about a new sign-in address show names and addresses as text", async () => {
  onlyText((await as("boss", () => account.requestEmailChange(form({ email: "next@example.com", current: "right-1234" })))).mails[0], 1);
  const { token, hash, expiresAt } = newEmailChange(new Date());
  await db.insert(users).values({ email: "old@example.com", passwordHash: "set", pendingEmail: "<b>MARK</b>@example.com", pendingEmailHash: hash, pendingEmailExpires: expiresAt });
  onlyText((await as("boss", () => confirm.POST(new NextRequest("http://localhost:3000/api/account/confirm-email", { method: "POST", body: form({ token }) })))).mails[0], 0);
});

test("the mail about a visit shows what the visitor and the title say as text, each in its own line", async () => {
  for (const kind of ["first_open", "click"] as const) {
    const { mails: [mail] } = await visit(kind);
    onlyText(mail, 1);
    assert.equal(mail.text.split("\n").length, 6);
  }
});

test("in a group message, what came from outside is no link, no format and mentions nobody", async () => {
  await db.insert(notifyChannels).values([{ id: "w", orgId: "org", userId: "rep", type: "wecom", config: { webhook: WECOM } }, { id: "d", orgId: "org", userId: "rep", type: "dingtalk", config: { webhook: DINGTALK } }]);
  await db.update(users).set({ name: OUTSIDE }).where(eq(users.id, "rep"));
  const sent = [...(await visit()).robots, ...(await visit("click")).robots];
  for (const channelId of ["w", "d"]) sent.push(...(await as("rep", () => settings.testChannel("org", form({ channelId })))).robots);
  assert.equal(sent.length, 6);
  for (const { body } of sent) {
    const { markdown, at } = JSON.parse(body) as { markdown: { content?: string; text?: string; title?: string }; at?: unknown };
    assert.equal(at, undefined);
    const text = markdown.content ?? markdown.text!;
    assert.ok(text.includes("MARK"));
    assert.deepEqual([...text.matchAll(/\]\(([^)]*)\)/g)].map((m) => m[1]).filter((to) => !to.startsWith("http://localhost:3000/slides/deck?")), []);
    for (const part of [text, markdown.title ?? ""]) assert.doesNotMatch(part, /<@|<font|<a\b|<b>|\*\*MARK|`|!\[|https?:\/\/outside|@所有人|@all|\n# /);
  }
});

test("every DingTalk message has the word its robots are told to ask for, whatever else its title says", async () => {
  await db.insert(notifyChannels).values([{ id: "w", orgId: "org", userId: "rep", type: "wecom", config: { webhook: WECOM } }, { id: "d", orgId: "org", userId: "rep", type: "dingtalk", config: { webhook: DINGTALK } }]);
  const markdowns = (robots: { url: string; body: string }[], url: string) => robots.filter((r) => r.url === url).map((r) => JSON.parse(r.body).markdown);
  const alerts: [kind: "first_open" | "repeat_open" | "click", action?: string][] = [["first_open"], ["click", OUTSIDE], ...["whatsapp", "quote_form", "book_call", "pdf", "email", "tel", undefined].map((a): ["click", string?] => ["click", a]), ["repeat_open"]];
  for (const customerName of ["Müller", null, OUTSIDE, "WebDeck"]) {
    await db.update(decks).set({ customerName }).where(eq(decks.id, "deck"));
    for (const [kind, action] of alerts) {
      await db.delete(notifications); // an open soon after another is merged with it
      const { robots } = await as("rep", () => notifyVisit({ publicationId: "pub", visitId: "v", visitorId: "vr", kind, action }));
      const [{ title, text }] = markdowns(robots, DINGTALK);
      assert.match(title, /^Allpage 提醒：./);
      assert.equal(text.split("\n")[0], `### ${title}`);
      const [{ content }] = markdowns(robots, WECOM);
      assert.equal(content.split("\n")[0], `**${title.replace("Allpage 提醒：", "")}**`);
    }
  }
  await db.update(decks).set({ customerName: OUTSIDE }).where(eq(decks.id, "deck"));
  const [{ title, text }] = markdowns((await as("rep", () => settings.testChannel("org", form({ channelId: "d" })))).robots, DINGTALK);
  assert.deepEqual([title, text.split("\n")[0]], ["Allpage 测试消息", "### Allpage 测试消息"]);
});

test("the record of an alert names the robot's service and host, and nothing else of its address", async () => {
  const to = (id: string, type: "wecom" | "dingtalk", webhook: string) => ({ id, orgId: "org", userId: "rep", type, config: { webhook } });
  await db.insert(notifyChannels).values([to("w", "wecom", WECOM), to("d", "dingtalk", DINGTALK), to("old", "wecom", "https://name:SECRET@robot.example.com/SECRET?key=SECRET#SECRET"), to("none", "dingtalk", "SECRET")]);
  await visit();
  const rows = await db.select().from(notifications);
  assert.doesNotMatch(JSON.stringify(rows), /SECRET/);
  assert.deepEqual(rows.map((n) => n.target).sort(), ["dingtalk", "dingtalk oapi.dingtalk.com", "rep@example.com", "wecom qyapi.weixin.qq.com", "wecom robot.example.com"]);
});

const says = (to: URL | undefined) => { const e = errorInUrl(to?.searchParams.get("error") ?? undefined); return e && sentence("zh", e); };

test("only an https address of the chosen service is taken, and a wrong one is answered with what to do", async () => {
  for (const [type, webhook] of [
    ["wecom", "http://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=SECRET-KEY"], ["wecom", "https://robot.example.com/send?key=SECRET-KEY"], ["wecom", DINGTALK], ["dingtalk", WECOM],
    ["wecom", "https://qyapi.weixin.qq.com:8443/send?key=SECRET-KEY"], ["wecom", "https://qyapi.weixin.qq.com.example.com/?key=SECRET-KEY"], ["wecom", "https://qyapi.weixin.qq.com@example.com/?key=SECRET-KEY"],
    ["wecom", "https://name:word@qyapi.weixin.qq.com/?key=SECRET-KEY"], ["dingtalk", "https://127.0.0.1/robot/send"], ["dingtalk", "SECRET-KEY"], ["wecom", ""],
  ]) {
    const { to } = await as("rep", () => settings.addChannel("org", form({ type, webhook })));
    assert.ok(says(to)?.includes(type === "wecom" ? "企业微信" : "钉钉"), webhook);
    assert.doesNotMatch(to!.href, /SECRET/);
  }
  assert.equal((await db.select().from(notifyChannels)).length, 0);
  for (const [type, webhook] of [["wecom", ` ${WECOM} `], ["dingtalk", DINGTALK]]) assert.equal((await as("rep", () => settings.addChannel("org", form({ type, webhook })))).to?.search, "?saved=channel");
  assert.deepEqual((await db.select().from(notifyChannels)).map((c) => c.config.webhook).sort(), [DINGTALK, WECOM]);
});

test("an address stored before that is not one of these gets nothing, stays as it is, and its owner reads why", async () => {
  const old = "https://robot.example.com/send?key=SECRET-KEY";
  await db.insert(notifyChannels).values([{ id: "old", orgId: "org", userId: "rep", type: "wecom", config: { webhook: old } }, { id: "swapped", orgId: "org", userId: "rep", type: "dingtalk", config: { webhook: WECOM } }]);
  const { robots, mails, log } = await visit();
  assert.deepEqual([robots, mails.length, log], [[], 1, ""]);
  const rows = (await db.select().from(notifications)).filter((n) => n.channel !== "email");
  assert.deepEqual(rows.map((n) => [n.status, n.error]), [["failed", "robot.address"], ["failed", "robot.address"]]);
  const tested = await as("rep", () => settings.testChannel("org", form({ channelId: "old" })));
  assert.deepEqual(tested.robots, []);
  assert.match(says(tested.to)!, /没有发送/);
  assert.equal((await db.select().from(notifyChannels).where(eq(notifyChannels.id, "old")))[0].config.webhook, old);
});

test("a test message is for the robot's owner and admins, as removing it is", async () => {
  await db.insert(notifyChannels).values([{ id: "mine", orgId: "org", userId: "rep", type: "wecom", config: { webhook: WECOM } }, { id: "all", orgId: "org", type: "wecom", config: { webhook: WECOM } }]);
  const asks = async (who: string, channelId: string) => (await as(who, () => settings.testChannel("org", form({ channelId })))).robots.length;
  assert.deepEqual([await asks("other", "mine"), await asks("other", "all"), await asks("rep", "all")], [0, 0, 0]);
  assert.deepEqual([await asks("rep", "mine"), await asks("boss", "mine"), await asks("boss", "all")], [1, 1, 1]);
  assert.match(says((await as("other", () => settings.testChannel("org", form({ channelId: "mine" })))).to)!, /没有权限/);
  await as("other", () => settings.removeChannel("org", form({ channelId: "mine" })));
  assert.equal((await db.select().from(notifyChannels)).length, 2);
});

test("a test message DingTalk's security settings refuse says what to change; every other refusal still gives its code", async () => {
  await db.insert(notifyChannels).values([{ id: "w", orgId: "org", userId: "rep", type: "wecom", config: { webhook: WECOM } }, { id: "d", orgId: "org", userId: "rep", type: "dingtalk", config: { webhook: DINGTALK } }]);
  const tested = async (channelId: string, answer: () => Response) => (await as("rep", () => settings.testChannel("org", form({ channelId })), answer)).to!.searchParams;
  const refused = errorInUrl((await tested("d", () => Response.json({ errcode: 310000, errmsg: "keywords not in content" }))).get("error")!)!;
  assert.match(sentence("zh", refused), /安全设置只选「自定义关键词」，填 Allpage/);
  assert.match(sentence("en", refused), /choose only “custom keyword” under security, enter Allpage/);
  for (const [channelId, answer, code] of [
    ["d", () => Response.json({ errcode: 300001 }), "errcode 300001"], ["w", () => Response.json({ errcode: 310000 }), "errcode 310000"], ["d", () => new Response("", { status: 404 }), "HTTP 404"],
  ] as const) assert.deepEqual([...await tested(channelId, answer)], [["test", code]]);
});
