import { and, desc, eq, gt, ne, sql } from "drizzle-orm";
import { db, withTransaction } from "@/lib/db";
import { decks, members, notifications, notifyChannels, orgs, publications, users, visitors, visits } from "@/lib/db/schema";
import { visitNumber } from "@/lib/analytics";
import { sendEmail, type SendEnds } from "@/lib/email";
import { appUrl } from "@/lib/urls";
import { postWebhook } from "@/lib/webhook";

export type NotifyKind = "first_open" | "repeat_open" | "click";

/** Alerts one link sends in any hour: this many of openings, and as many of clicks. The visits are recorded all the same. */
const ALERTS_PER_HOUR = 60;
const LAST_ALERT = `一小时内已发了 ${ALERTS_PER_HOUR} 条提醒，后面的暂时不发，过一阵会自动恢复。没发的请到「谁看了」里查看。`;
/** The recorded reason of an alert that was over the limit. */
export const TOO_MANY = "too-many";

const COUNTRY: Record<string, string> = { DE: "德国", US: "美国", GB: "英国", FR: "法国", ES: "西班牙", IT: "意大利", NL: "荷兰", AE: "阿联酋", SA: "沙特", BR: "巴西", MX: "墨西哥", JP: "日本", KR: "韩国", AU: "澳大利亚", CA: "加拿大", IN: "印度", RU: "俄罗斯", TR: "土耳其", PL: "波兰", VN: "越南", TH: "泰国", ID: "印尼", MY: "马来西亚", SG: "新加坡", PH: "菲律宾", EG: "埃及", ZA: "南非", NG: "尼日利亚", CN: "中国", HK: "中国香港", TW: "中国台湾" };
export const countryName = (c?: string | null) => (c ? COUNTRY[c] ?? c : "未知地区");
const SOURCE: Record<string, string> = { wa: "WhatsApp", em: "邮件", qr: "二维码", ref: "外部链接", direct: "直接打开" };

/** An alert's record: why it failed, or null. One that may have arrived is recorded as failed too, with the reason telling them apart. */
const RECORD: SendEnds<string | null> = { sent: () => null, notSent: (why) => why, unsure: (why) => why };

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
      await db.insert(notifications).values({ orgId: org.id, publicationId: pub.id, visitorId: visitor.id, visitId: visit.id, kind: opts.kind, channel: "-", status: "skipped", error: "merged" });
      return;
    }
  }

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
      ...(full ? { status: "skipped" as const, error: TOO_MANY } : { status: "failed" as const, error: "not finished" }),
    }).returning({ id: notifications.id });
    return { id: row.id, at, full, last: sent === ALERTS_PER_HOUR - 1 };
  });
  if (place.full) return;

  const { headline, lines, link, linkLabel } = visitAlert({ kind: opts.kind, action: opts.action, deck, visit, visitor, number });
  if (place.last) lines.push(LAST_ALERT);

  // channels: owner's email (default on) + any wecom/dingtalk webhooks for the owner or the whole org
  const channels = await db.select().from(notifyChannels).where(and(eq(notifyChannels.orgId, org.id), eq(notifyChannels.enabled, true)));
  const mine = channels.filter((c) => !c.userId || c.userId === owner.id);
  const emailOff = channels.some((c) => c.type === "email" && c.userId === owner.id && !c.enabled);
  const tasks: Promise<void>[] = [];

  if (!emailOff && owner.email) {
    tasks.push(record("email", owner.email, async () => {
      return sendEmail({
        to: owner.email!, subject: `${headline} · ${deck.title}`,
        // theme-lint:off — reminder email HTML
        html: `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:24px"><p style="font-size:13px;color:#666">WebDeck 提醒</p><h2 style="font-weight:500;margin:0 0 12px">${headline}</h2>${lines.map((l) => `<p style="margin:4px 0;color:#333">${l}</p>`).join("")}<p style="margin-top:20px"><a href="${link}" style="display:inline-block;background:#111;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none">${linkLabel}</a></p></div>`,
        // theme-lint:on
        text: `${headline}\n${lines.join("\n")}\n${link}`,
      }, RECORD);
    }));
  }
  for (const c of mine) {
    if (c.type === "wecom" && c.config.webhook) {
      tasks.push(record("wecom", c.config.webhook, async () => {
        const content = `**${headline}**\n${lines.map((l) => "> " + l).join("\n")}\n[${linkLabel}](${link})`;
        return postWebhook(c.config.webhook!, { msgtype: "markdown", markdown: { content } }, RECORD);
      }));
    } else if (c.type === "dingtalk" && c.config.webhook) {
      tasks.push(record("dingtalk", c.config.webhook, async () => {
        const text = `### ${headline}\n\n${lines.map((l) => "- " + l).join("\n")}\n\n[${linkLabel}](${link})`;
        return postWebhook(c.config.webhook!, { msgtype: "markdown", markdown: { title: headline, text } }, RECORD);
      }));
    }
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
  deck: { id: string; kind: string; title: string; customerName: string | null };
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
    link: appUrl(`/${page ? "pages" : "slides"}/${deck.id}?tab=analytics`),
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
