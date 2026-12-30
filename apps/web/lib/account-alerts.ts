// The mails an account gets about its money: a payment arrived, the balance is nearly used up, and a month's spending went
// over the number its owner chose. Each occasion has a name that is recorded before the mail goes out, so it is told once.
import { and, desc, eq, gt, gte, inArray, sql } from "drizzle-orm";
import { billing } from "@/lib/charging";
import { db } from "@/lib/db";
import { accountAlerts, balances, ledger, users } from "@/lib/db/schema";
import { sendEmail } from "@/lib/email";
import { logFailure, logMail } from "@/lib/errors";
import { parseLang, type Lang } from "@/lib/i18n/core";
import { balanceOf } from "@/lib/ledger";
import { mailHtml, mailLink } from "@/lib/markup";
import { monthStartUtc } from "@/lib/pages/images";
import { dollars } from "@/lib/receipt";
import type { Paid } from "@/lib/topup";
import { appUrl } from "@/lib/urls";

/** Below this, in micros, a balance is nearly used up: a page or a few changes are left. */
export const LOW_BALANCE = 1_000_000;

/** What someone spent since the first of the month (UTC), less what was given back. */
export async function spentThisMonth(userId: string, now = new Date()): Promise<number> {
  const [row] = await db.select({ micros: sql<string>`coalesce(-sum(${ledger.micros}), 0)` }).from(ledger)
    .innerJoin(balances, eq(balances.id, ledger.balanceId))
    .where(and(eq(balances.userId, userId), inArray(ledger.kind, ["charge", "refund"]), gte(ledger.createdAt, monthStartUtc(now))));
  return Math.max(0, Number(row.micros));
}

type Alert = { key: string; subject: string; lines: string[] };

function lowBalance(left: number, lang: Lang): Omit<Alert, "key"> {
  return lang === "zh"
    ? { subject: `你的 Allpage 余额还剩 ${dollars(left)}`, lines: ["用完以后，Allpage 的 AI 就不能代写了，直到你充值。用你自己的 AI 写不受影响，一直免费。"] }
    : { subject: `Your Allpage balance is down to ${dollars(left)}`, lines: ["Once it is used up, Allpage's AI stops writing until you add money. Writing with your own AI stays free."] };
}

function overLimit(spent: number, limit: number, lang: Lang): Omit<Alert, "key"> {
  return lang === "zh"
    ? { subject: `你这个月在 Allpage 花了 ${dollars(spent)}`, lines: [`超过了你设的 ${dollars(limit)}。`, "这只是提醒，代写不会停。这个数可以在余额页修改。"] }
    : { subject: `You have spent ${dollars(spent)} on Allpage this month`, lines: [`That is over the ${dollars(limit)} you set.`, "This is only a reminder: writing goes on. You can change the number on the balance page."] };
}

/** What holds for the account now. One low balance per time money was added; one month per number chosen for it. */
async function due(userId: string, monthlyAlert: number | null, lang: Lang, now: Date): Promise<Alert[]> {
  const [[held], spent] = await Promise.all([
    db.select({ left: balances.micros, added: ledger.id }).from(balances).innerJoin(ledger, eq(ledger.balanceId, balances.id))
      .where(and(eq(balances.userId, userId), inArray(ledger.kind, ["topup", "adjustment"]), gt(ledger.micros, 0))).orderBy(desc(ledger.id)).limit(1),
    monthlyAlert === null ? 0 : spentThisMonth(userId, now),
  ]);
  return [
    // below zero after a refund or a dispute: the balance page says why, and nothing is about to run out
    ...(held && held.left >= 0 && held.left < LOW_BALANCE ? [{ key: `low:${held.added}`, ...lowBalance(held.left, lang) }] : []),
    ...(monthlyAlert !== null && spent > monthlyAlert ? [{ key: `month:${now.toISOString().slice(0, 7)}:${monthlyAlert}`, ...overLimit(spent, monthlyAlert, lang) }] : []),
  ];
}

type Owner = { id: string; email: string; lang: Lang };
async function ownerOf(userId: string): Promise<(Owner & { monthlyAlert: number | null }) | null> {
  const [user] = await db.select({ email: users.email, lang: users.lang, monthlyAlert: users.monthlyAlertMicros }).from(users).where(eq(users.id, userId));
  return user?.email ? { id: userId, email: user.email, lang: parseLang(user.lang), monthlyAlert: user.monthlyAlert } : null;
}

/** Sends one mail, unless the account got it before. */
async function tellOnce({ id: userId, email, lang }: Owner, { key, subject, lines }: Alert): Promise<void> {
  // whoever records it sends it, also when two turns end at the same moment
  const [mine] = await db.insert(accountAlerts).values({ userId, key }).onConflictDoNothing().returning();
  if (!mine) return;
  const link = appUrl("/settings/balance"), label = lang === "zh" ? "查看余额" : "See your balance";
  const arrived = await sendEmail({
    to: email, subject,
    // theme-lint:off — email HTML, not workspace UI
    html: mailHtml`<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:24px"><p style="font-size:13px;color:#666">Allpage</p><h2 style="font-weight:500;margin:0 0 12px">${subject}</h2>${lines.map((l) => mailHtml`<p style="margin:4px 0;color:#333">${l}</p>`)}<p style="margin-top:20px">${mailLink(link, "display:inline-block;background:#111;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none", label)}</p></div>`,
    // theme-lint:on
    text: [subject, ...lines, link].join("\n"),
  }, { sent: () => true, unsure: (why) => { logMail("account alert mail", why); return true; }, notSent: (why) => { logMail("account alert mail", why); return false; } });
  // certainly not sent: the next turn, or the next notice of the payment, tries again
  if (!arrived) await db.delete(accountAlerts).where(and(eq(accountAlerts.userId, userId), eq(accountAlerts.key, key)));
}

/** Tells an account what it has not been told yet. Runs after a paid turn, when nobody waits for it, and never fails. */
export async function alertAccount(userId: string, now = new Date()): Promise<void> {
  if (!billing()) return;
  try {
    const user = await ownerOf(userId);
    if (user) for (const alert of await due(userId, user.monthlyAlert, user.lang, now)) await tellOnce(user, alert);
  } catch (e) { logFailure("account alert", e); }
}

/** Confirms a payment, once, however often its notice comes. Never fails: the money is there without the mail too. */
export async function confirmTopUp({ userId, paymentId, micros }: Paid): Promise<void> {
  try {
    const user = await ownerOf(userId);
    if (!user) return;
    const amount = dollars(micros), left = dollars(await balanceOf(userId));
    await tellOnce(user, { key: `topup:${paymentId}`, ...(user.lang === "zh"
      ? { subject: `已到账 ${amount}`, lines: [`你的 Allpage 余额现在是 ${left}。`] }
      : { subject: `${amount} added to your Allpage balance`, lines: [`Your balance is now ${left}.`] }) });
  } catch (e) { logFailure("account alert", e); }
}
