import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { spentThisMonth } from "@/lib/account-alerts";
import { LOW_BALANCE, moneyOf } from "@/lib/charging";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { balanceOf, MICROS_PER_DOLLAR } from "@/lib/ledger";
import { dollars, workText } from "@/lib/receipt";
import { statement, type Entry } from "@/lib/statement";
import { getI18n } from "@/lib/i18n/server";
import { withContact } from "@/components/contact";
import { InSpace } from "@/components/shell/in-space";
import { PageHeader } from "@/components/ui";
import { cameBack, REFUND_DAYS, showsBalance, TOPUPS, topups } from "@/lib/topup";
import { addMoney, setMonthlyAlert } from "./actions";
import { FollowPayment } from "./follow-payment";

export async function generateMetadata() { return showsBalance() ? { title: (await getI18n()).t("余额") } : {}; }
export const dynamic = "force-dynamic";

const KINDS: Record<Entry["kind"], string> = { topup: "充值@entry", charge: "AI 代写", refund: "退回", adjustment: "调整" };

/** What an entry is called. Money that somebody else added by hand reads as added, not as a correction. */
function called(e: Entry): string {
  if (e.takenBack) return e.micros > 0 ? "已加回充值" : e.takenBack === "dispute" ? "银行收回充值" : "充值退款";
  return e.kind === "adjustment" && e.micros > 0 ? "存入" : KINDS[e.kind];
}

/** The signed-in person's own balance, whichever space they are in, with every entry of the ledger. There is no such page while nothing is charged and no money can be added. */
export default async function Balance({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!showsBalance()) notFound();
  const m = await requireMembership();
  const { before, alert, paid } = await searchParams;
  const { t, lang, fmtDate } = await getI18n();
  const back = typeof paid === "string" ? await cameBack(m.user.id, paid) : null;
  const [balance, money, spent, [{ limit }], { entries, more }] = await Promise.all([
    balanceOf(m.user.id), moneyOf(m.user.id, false), spentThisMonth(m.user.id), db.select({ limit: users.monthlyAlertMicros }).from(users).where(eq(users.id, m.user.id)),
    statement(m.user.id, typeof before === "string" && /^\d{1,15}$/.test(before) ? Number(before) : null),
  ]);

  const showLowAlert = !!money && balance >= 0;

  return (
    <InSpace space={m.org.id}>
      <div className="mx-auto max-w-[860px]">
        <PageHeader title={t("余额")} eyebrow={m.user.email}>{t(money ? "让 Allpage 的 AI 代写时，从这里扣钱。用你自己的 AI 写是免费的。" : "现在不收费，以后开启收费时从这里扣。")}</PageHeader>
        <div className="mb-10">
          <div className="text-[32px] leading-tight text-text">{dollars(balance)}</div>
          <p className="mt-2 text-[14px] text-muted">{t("本月已花 {amount}。", { amount: dollars(spent) })}{!topups() && <> {withContact("要充值，请写信到 {contact}。", t)}</>}</p>
          {balance < 0 && <p className="mt-4 note-warn">{t("有一笔充值已退款或被银行收回，余额不够减。再充值会先补上这部分。")}</p>}
          {typeof back === "number" && <p role="status" className="mt-4 note">{t("已到账 {amount}。", { amount: dollars(back) })}</p>}
          {back === "waiting" && <FollowPayment late={withContact("付款还没有确认完。请过几分钟刷新页面。如果一直没有到账，请写信到 {contact}。", t)} />}
          {money && (
            <p className="mt-4 text-[14px] text-muted">
              {t("写一稿加两次 AI 修改，一共大概 {from} 到 {to}", { from: dollars(money.from), to: dollars(money.to) })}{lang === "zh" ? "。" : ". "}
              {[t("材料越多、写得越长、配图越多就越贵。"), t("回退不退钱。"), t("翻译、提取产品卡片、上传文件时读取文字，现在都不收费。")].join(lang === "zh" ? "" : " ")}
            </p>
          )}
        </div>
        {topups() && (
          <section aria-labelledby="add-money" className="mb-10 space-y-3 text-[14px] text-muted">
            <h2 id="add-money" className="text-[16px] text-text">{t("充值")}</h2>
            <form action={addMoney} className="flex flex-wrap gap-3">
              {TOPUPS.map((n) => <button key={n} type="submit" name="dollars" value={n} className="btn-ghost">{`$${n}`}</button>)}
            </form>
            {paid === "closed" && <p role="alert" className="note-warn">{t("现在打不开付款页，没有扣钱。请过一会儿再试。")}</p>}
            <p>{t("充多少到账多少。在 Stripe 的页面付款，Allpage 看不到你的卡号。")}</p>
            <p>{withContact("充值后 {days} 天内写信到 {contact}，可退还没用过的部分。先存入的先用。", t, { days: REFUND_DAYS })}</p>
          </section>
        )}
        <div className="mb-10 space-y-3 text-[14px] text-muted">
          {showLowAlert && <p>{t("余额低于 {amount} 时，页面上会提醒，也会发一封邮件到 {email}。", { amount: dollars(LOW_BALANCE), email: m.user.email })}</p>}
          <form action={setMonthlyAlert} className="space-y-2">
            <label htmlFor="monthly-alert" className="block">{t(showLowAlert ? "本月花费超过这个数时，也发邮件提醒我（美元，留空就不提醒）" : "本月花费超过这个数时，发邮件提醒我（美元，留空就不提醒）")}</label>
            <div className="flex items-center gap-3">
              <input id="monthly-alert" name="dollars" type="number" inputMode="decimal" min="0.01" max="100000" step="0.01" defaultValue={limit === null ? "" : limit / MICROS_PER_DOLLAR} key={limit} className="input max-w-40" />
              <button type="submit" className="btn-ghost h-10">{t("保存")}</button>
              {alert === "saved" && <span role="status">{t("已保存。")}</span>}
            </div>
            {alert === "invalid" && <p role="alert" className="note-warn">{t("请填一个 0.01 到 100000 之间的金额，或者留空。")}</p>}
            {alert === "unknown" && <p role="alert" className="note-warn">{t("没有收到保存结果，不能确定提醒金额有没有保存。请刷新页面看一看。")}</p>}
            <p className="text-[13px]">{t("这只是提醒，代写不会停。每月 1 日重新计算。")}</p>
          </form>
        </div>
        {entries.length === 0 ? <p className="text-[14px] text-muted">{t("还没有记录。")}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead>
                <tr className="border-b border-line text-[13px] text-muted">
                  <th className="py-2 pr-4 font-normal">{t("时间")}</th><th className="py-2 pr-4 font-normal">{t("内容")}</th>
                  <th className="py-2 text-right sm:pr-4 font-normal">{t("金额")}</th><th className="hidden py-2 text-right font-normal sm:table-cell">{t("余额")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {entries.map((e) => (
                  <tr key={e.id} className="align-top">
                    <td className="whitespace-nowrap py-3 pr-4 text-muted">{fmtDate(e.at)}</td>
                    <td className="py-3 pr-4 wrap-anywhere">
                      {t(called(e))}
                      {(e.kind === "charge" || e.kind === "refund") && <> · {e.page ? <Link href={e.page.href} className="link">{e.page.title}</Link> : <span className="text-muted">{t("（已删除，或你已经打不开）")}</span>}</>}
                      {e.kind === "charge" && e.work && <span className="block text-[13px] text-muted">{workText(e.work, lang)}</span>}
                    </td>
                    <td className="whitespace-nowrap py-3 text-right tabular-nums sm:pr-4">
                      {e.micros > 0 ? "+" : ""}{dollars(e.micros, 4)}
                      <span className="block text-[13px] text-muted sm:hidden">{t("余额")} {dollars(e.balanceAfter, 4)}</span>
                    </td>
                    <td className="hidden whitespace-nowrap py-3 text-right tabular-nums sm:table-cell">{dollars(e.balanceAfter, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {more && <p className="mt-6 text-[14px]"><Link href={`/settings/balance?before=${entries.at(-1)!.id}`} className="link">{t("更早的记录")}</Link></p>}
      </div>
    </InSpace>
  );
}
