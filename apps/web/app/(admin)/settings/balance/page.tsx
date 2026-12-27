import Link from "next/link";
import { requireMembership } from "@/lib/tenant";
import { balanceOf } from "@/lib/ledger";
import { dollars, workText } from "@/lib/receipt";
import { statement, type Entry } from "@/lib/statement";
import { getI18n } from "@/lib/i18n/server";
import { withContact } from "@/components/contact";
import { InSpace } from "@/components/shell/in-space";
import { PageHeader } from "@/components/ui";

export async function generateMetadata() { return { title: (await getI18n()).t("余额") }; }
export const dynamic = "force-dynamic";

const KINDS: Record<Entry["kind"], string> = { topup: "存入", charge: "AI 代写", refund: "退回", adjustment: "调整" };

/** The signed-in person's own balance, whichever space they are in, with every entry of the ledger. */
export default async function Balance({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const m = await requireMembership();
  const { before } = await searchParams;
  const { t, lang, fmtDate } = await getI18n();
  const [balance, { entries, more }] = await Promise.all([balanceOf(m.user.id), statement(m.user.id, typeof before === "string" && /^\d{1,15}$/.test(before) ? Number(before) : null)]);

  return (
    <InSpace space={m.org.id}>
      <div className="mx-auto max-w-[860px]">
        <PageHeader title={t("余额")} eyebrow={m.user.email}>{t("让 Allpage 的 AI 代写时，从这里扣钱。用你自己的 AI 写是免费的。")}</PageHeader>
        <div className="mb-10">
          <div className="text-[32px] leading-tight text-text">{dollars(balance)}</div>
          <p className="mt-2 text-[14px] text-muted">{withContact("要充值，请写信到 {contact}。", t)}</p>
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
                      {t(KINDS[e.kind === "adjustment" && e.micros > 0 ? "topup" : e.kind])}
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
