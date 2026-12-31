import { and, desc, eq, gt, ne, or, sql } from "drizzle-orm";
import { db, withTransaction } from "@/lib/db";
import { decks, members, notifications, notifyChannels, orgs, publications, users, visitors, visits } from "@/lib/db/schema";
import { alertReason, MERGED, NOT_FINISHED, TOO_MANY } from "@/lib/alert-reasons";
import { visitNumber } from "@/lib/analytics";
import { sendEmail, type SendEnds } from "@/lib/email";
import { logFailure, withCode } from "@/lib/errors";
import { mailHtml, mailLink, oneLine, robotLink, robotText } from "@/lib/markup";
import type { DeckKind } from "@/lib/kinds";
import { studioUrl } from "@/lib/studio-url";
import { postRobot, robotAddress, robotTarget, WRONG_ADDRESS } from "@/lib/webhook";

export type NotifyKind = "first_open" | "repeat_open" | "click";

/** Alerts one link sends in any hour: this many of openings, and as many of clicks. The visits are recorded all the same. */
const ALERTS_PER_HOUR = 60;
const LAST_ALERT = `一小时内已发了 ${ALERTS_PER_HOUR} 条提醒，后面的暂时不发，过一阵会自动恢复。没发的请到「谁看了」里查看。`;

const COUNTRY: Record<string, string> = { DE: "德国", US: "美国", GB: "英国", FR: "法国", ES: "西班牙", IT: "意大利", NL: "荷兰", AE: "阿联酋", SA: "沙特", BR: "巴西", MX: "墨西哥", JP: "日本", KR: "韩国", AU: "澳大利亚", CA: "加拿大", IN: "印度", RU: "俄罗斯", TR: "土耳其", PL: "波兰", VN: "越南", TH: "泰国", ID: "印尼", MY: "马来西亚", SG: "新加坡", PH: "菲律宾", EG: "埃及", ZA: "南非", NG: "尼日利亚", CN: "中国", HK: "中国香港", TW: "中国台湾" };
export const countryName = (c?: string | null) => (c ? COUNTRY[c] ?? c : "未知地区");
const SOURCE: Record<string, string> = { wa: "WhatsApp", em: "邮件", qr: "二维码", ref: "外部链接", direct: "直接打开" };

/** An alert's record: why it failed, or null. A service that refused it or did not answer goes to the log too, by channel and code; an address that was not even tried is its owner's to see to. One that may have arrived is recorded as failed too, with the reason telling them apart. */
function recordOf(kind: Channel["type"]): SendEnds<string | null> {
  const failed = (why: string) => {
    const reason = alertReason(why);
    if (why !== WRONG_ADDRESS) logFailure("visit alert", withCode(new Error("not sent, or may not have been"), reason), { kind });
    return reason;
  };
  return { sent: () => null, notSent: failed, unsure: failed };
}

type Channel = typeof notifyChannels.$inferSelect;

/** Whether a person gets one org's alerts by mail: yes until they turn it off. `channels` are all of that org's, those turned off too. */
export const mailAlertsOn = (channels: Channel[], userId: string) => !channels.some((c) => c.type === "email" && c.userId === userId && !c.enabled);

/** Turns a person's mail alerts of one org on or off. Two clicks at once can have stored the switch twice, so every row of it is set. */
export async function setMailAlerts(orgId: string, userId: string, enabled: boolean) {
  const set = await db.update(notifyChannels).set({ enabled })
    .where(and(eq(notifyChannels.orgId, orgId), eq(notifyChannels.userId, userId), eq(notifyChannels.type, "email"))).returning();
  if (!set.length) await db.insert(notifyChannels).values({ orgId, userId, type: "email", enabled });
}

/**
 * Who hears of a visit to this person's project: they themselves, by mail and their own robots, and the company's robots.
 * Once they have left the company only its robots do, or its admins by mail when no robot of its can be sent to.
 */
async function recipients(orgId: string, ownerId: string) {
  // One after the other. With the people read first, a removal in between would leave them here and their mail switch gone, which reads as on.
  const channels = await db.select().from(notifyChannels).where(eq(notifyChannels.orgId, orgId));
  const people = await db.select({ id: users.id, email: users.email }).from(members).innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.orgId, orgId), or(eq(members.userId, ownerId), eq(members.role, "admin"))));
  const owner = people.find((p) => p.id === ownerId);
  const robots = channels.flatMap(({ type, userId, enabled, config: { webhook } }) =>
    type !== "email" && enabled && webhook && (!userId || userId === owner?.id) ? [{ type, webhook }] : []);
  const toAdmins = !owner && !robots.some((r) => robotAddress(r.type, r.webhook));
  const readers = owner ? [owner] : toAdmins ? people : [];
  return { robots, toAdmins, mails: readers.flatMap((p) => (p.email && mailAlertsOn(channels, p.id) ? [p.email] : [])) };
}

/** Sends "your proposal (or page) was opened / clicked" alerts for one visit. Called from after() so it never blocks the beacon. */
export async function notifyVisit(opts: { publicationId: string; visitId: string; visitorId: string; kind: NotifyKind; action?: string }) {
  const [row] = await db
    .select({ pub: publications, deck: decks, org: orgs, owner: users, visit: visits, visitor: visitors, number: visitNumber })
    .from(publications)
    .innerJoin(decks, eq(decks.id, publications.deckId))
    .innerJoin(orgs, eq(orgs.id, publications.orgId))
    .innerJoin(users, eq(users.id, decks.ownerId))
    .innerJoin(visits, eq(visits.id, opts.visitId))
    .innerJoin(visitors, eq(visitors.id, opts.visitorId))
    .where(eq(publications.id, opts.publicationId))
    .limit(1);
  if (!row) return;
  const { pub, deck, org, owner, visit, visitor, number } = row;

  // merge repeated opens within the org's window (PRD 5.6: first open always alerts; repeats are coalesced)
  if (opts.kind === "repeat_open") {
    const minutes = org.settings.repeatNotifyMinutes ?? 60;
    const since = new Date(Date.now() - minutes * 60_000);
    const [recent] = await db.select({ id: notifications.id }).from(notifications)
      .where(and(eq(notifications.visitorId, visitor.id), eq(notifications.status, "sent"), gt(notifications.createdAt, since)))
      .orderBy(desc(notifications.createdAt)).limit(1);
    if (recent) {
      await db.insert(notifications).values({ orgId: org.id, publicationId: pub.id, visitorId: visitor.id, visitId: visit.id, kind: opts.kind, channel: "-", status: "skipped", error: MERGED });
      return;
    }
  }

  const { robots, mails, toAdmins } = await recipients(org.id, owner.id);
  if (!robots.length && !mails.length) return;

  // One place in the hour is taken before anything is sent, one alert at a time, so alerts at the same moment cannot
  // pass the limit together. All rows of one alert carry the same time, however many channels it goes to.
  const place = await withTransaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"alerts:" + pub.id}))`);
    const at = new Date();
    const [{ sent }] = await tx.select({ sent: sql<number>`count(distinct (${notifications.visitId}, ${notifications.kind}, ${notifications.createdAt}))::int` }).from(notifications)
      .where(and(eq(notifications.publicationId, pub.id), ne(notifications.status, "skipped"), gt(notifications.createdAt, new Date(at.getTime() - 60 * 60_000)),
        opts.kind === "click" ? eq(notifications.kind, "click") : ne(notifications.kind, "click")));
    const full = sent >= ALERTS_PER_HOUR;
    const [row] = await tx.insert(notifications).values({
      orgId: org.id, publicationId: pub.id, visitorId: visitor.id, visitId: visit.id, kind: opts.kind, channel: "-", createdAt: at,
      ...(full ? { status: "skipped" as const, error: TOO_MANY } : { status: "failed" as const, error: NOT_FINISHED }),
    }).returning({ id: notifications.id });
    return { id: row.id, at, full, last: sent === ALERTS_PER_HOUR - 1 };
  });
  if (place.full) return;

  const { headline, lines, link, linkLabel } = visitAlert({ kind: opts.kind, action: opts.action, deck, visit, visitor, number });
  if (place.last) lines.push(LAST_ALERT);

  const mailLines = toAdmins
    ? [...lines, `${deck.kind === "page" ? "这个页面" : "这份幻灯片"}是 ${owner.name?.trim() || owner.email} 做的，这位同事已不在公司，所以提醒发给管理员。`]
    : lines;
  const tasks: Promise<void>[] = [];

  for (const to of mails) {
    tasks.push(record("email", to, async () => {
      return sendEmail({
        to, subject: `${headline} · ${deck.title}`,
        // theme-lint:off — reminder email HTML
        html: mailHtml`<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:24px"><p style="font-size:13px;color:#666">Allpage 提醒</p><h2 style="font-weight:500;margin:0 0 12px">${headline}</h2>${mailLines.map((l) => mailHtml`<p style="margin:4px 0;color:#333">${l}</p>`)}<p style="margin-top:20px">${mailLink(link, "display:inline-block;background:#111;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none", linkLabel)}</p></div>`,
        // theme-lint:on
        text: [headline, ...mailLines].map(oneLine).concat(link).join("\n"),
      }, recordOf("email"));
    }));
  }
  for (const { type, webhook } of robots) {
    const body = type === "wecom"
      ? robotText`${lines.map((l) => robotText`> ${l}\n`)}${robotLink(link, linkLabel)}`
      : robotText`${lines.map((l) => robotText`- ${l}\n`)}\n${robotLink(link, linkLabel)}`;
    tasks.push(record(type, robotTarget(type), () => postRobot(type, webhook, { title: headline, body }, recordOf(type))));
  }
  await Promise.all(tasks);
  await db.delete(notifications).where(eq(notifications.id, place.id));

  /** Sends one alert and records it; `send` returns why it failed, or null. */
  async function record(channel: string, target: string, send: () => Promise<string | null>) {
    const error = await send();
    await db.insert(notifications).values({ orgId: org.id, publicationId: pub.id, visitorId: visitor.id, visitId: visit.id, kind: opts.kind, channel, target: target.slice(0, 80), status: error ? "failed" : "sent", error, createdAt: place.at });
  }
}

/** The words and link of one alert; each kind's analytics live in its own studio. */
export function visitAlert(o: {
  kind: NotifyKind; action?: string;
  deck: { id: string; kind: DeckKind; title: string; customerName: string | null };
  visit: { country: string | null; city: string | null; device: string | null; source: string | null };
  visitor: { email: string | null };
  /** Which open of this device the visit is. */
  number: number;
}) {
  const { deck, visit, visitor } = o;
  const page = deck.kind === "page";
  const who = deck.customerName || "有人";
  const sep = deck.customerName ? " " : "";
  const what = page ? "页面" : "幻灯片";
  const where = `${countryName(visit.country)}${visit.city ? " · " + visit.city : ""}`;
  const via = SOURCE[visit.source ?? ""] ?? visit.source ?? "";
  const headline =
    o.kind === "click" ? `${who}${sep}点击了「${actionLabel(o.action)}」` :
    o.kind === "first_open" ? `${who}${sep}首次打开了你的${what}` : `${who}${sep}再次打开了你的${what}`;
  const lines = [
    `${what}：${deck.title}`,
    `地点：${where}`,
    `设备：${visit.device ?? "未知"}${via ? " · 来自 " + via : ""}`,
    visitor.email ? `邮箱：${visitor.email}` : null,
    o.number > 1 ? `这是该设备第 ${o.number} 次打开` : null,
  ].filter((l): l is string => l !== null);
  return {
    headline, lines,
    link: studioUrl(deck, "?tab=analytics"),
    linkLabel: page ? "查看阅读情况" : "查看每页停留",
  };
}

export function actionLabel(a?: string) {
  return ({ whatsapp: "WhatsApp 聊天", quote_form: "索取正式报价", book_call: "预约通话", pdf: "下载 PDF", email: "发邮件", tel: "打电话" } as Record<string, string>)[a ?? ""] ?? a ?? "按钮";
}

/** Members who should see this org's alerts in the dashboard (used by settings page). */
export async function orgMembers(orgId: string) {
  return db.select({ member: members, user: users }).from(members).innerJoin(users, eq(users.id, members.userId)).where(eq(members.orgId, orgId));
}
