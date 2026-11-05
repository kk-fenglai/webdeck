import Link from "next/link";
import { requireMembership } from "@/lib/tenant";
import { deckListForOrg } from "@/lib/analytics";
import { Empty, PageHeader, StatusPill } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata() { return { title: (await getI18n()).t("方案") }; }
export const dynamic = "force-dynamic";

export default async function Decks() {
  const m = await requireMembership();
  const rows = await deckListForOrg(m.org.id);
  const { t, fmtDate } = await getI18n();
  return (
    <>
      <PageHeader title={t("方案")} actions={<Link href="/decks/new" className="btn-primary">{t("新建方案")}</Link>}>{t("一份方案一个链接。改了内容重新发布，客户手里的链接自动更新。")}</PageHeader>
      {rows.length === 0 ? (
        <Empty title={t("还没有方案")} action={<Link href="/decks/new" className="btn-primary">{t("新建第一份方案")}</Link>}>{t("从八段式外贸方案模板开始：封面、公司、为什么选我们、产品、报价、认证、交期、联系。")}</Empty>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-[14px]">
            <thead><tr className="label text-left"><th className="px-5 py-3 font-normal">{t("方案")}</th><th className="px-5 py-3 font-normal">{t("客户")}</th><th className="px-5 py-3 font-normal">{t("状态")}</th><th className="px-5 py-3 font-normal">{t("打开")}</th><th className="px-5 py-3 font-normal">{t("最近打开")}</th><th className="px-5 py-3 font-normal">{t("业务员")}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.deck.id} className="border-t border-line hover:bg-linen">
                  <td className="px-5 py-3"><Link href={`/decks/${r.deck.id}`} className="font-medium hover:text-rust-deep">{r.deck.title}</Link><div className="text-[12px] text-ash">{t("{lang} · 更新于 {d}", { lang: r.deck.lang, d: fmtDate(r.deck.updatedAt) })}</div></td>
                  <td className="px-5 py-3">{r.deck.customerName || "—"}<div className="text-[12px] text-ash">{r.deck.customerCountry}</div></td>
                  <td className="px-5 py-3"><StatusPill status={r.deck.status} /></td>
                  <td className="px-5 py-3 font-serif text-[20px]">{r.pub ? r.opens : "—"}</td>
                  <td className="px-5 py-3 text-body">{fmtDate(r.lastOpened)}</td>
                  <td className="px-5 py-3 text-body">{r.owner || r.ownerEmail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
