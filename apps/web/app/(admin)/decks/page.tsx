import Link from "next/link";
import { requireMembership } from "@/lib/tenant";
import { deckListForOrg } from "@/lib/analytics";
import { Empty, PageHeader, StatusPill, fmtDate } from "@/components/ui";

export const metadata = { title: "方案" };
export const dynamic = "force-dynamic";

export default async function Decks() {
  const m = await requireMembership();
  const rows = await deckListForOrg(m.org.id);
  return (
    <>
      <PageHeader title="方案" actions={<Link href="/decks/new" className="btn-primary">新建方案</Link>}>一份方案一个链接。改了内容重新发布，客户手里的链接自动更新。</PageHeader>
      {rows.length === 0 ? (
        <Empty title="还没有方案" action={<Link href="/decks/new" className="btn-primary">新建第一份方案</Link>}>从八段式外贸方案模板开始：封面、公司、为什么选我们、产品、报价、认证、交期、联系。</Empty>
      ) : (
        <div className="card p-0">
          <table className="w-full text-[14px]">
            <thead><tr className="label text-left"><th className="px-5 py-3 font-normal">方案</th><th className="px-5 py-3 font-normal">客户</th><th className="px-5 py-3 font-normal">状态</th><th className="px-5 py-3 font-normal">打开</th><th className="px-5 py-3 font-normal">最近打开</th><th className="px-5 py-3 font-normal">业务员</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.deck.id} className="border-t border-black/[.06] hover:bg-black/[.02]">
                  <td className="px-5 py-3"><Link href={`/decks/${r.deck.id}`} className="font-medium hover:underline">{r.deck.title}</Link><div className="text-[12px] text-black/40">{r.deck.lang} · 更新于 {fmtDate(r.deck.updatedAt)}</div></td>
                  <td className="px-5 py-3">{r.deck.customerName || "—"}<div className="text-[12px] text-black/40">{r.deck.customerCountry}</div></td>
                  <td className="px-5 py-3"><StatusPill status={r.deck.status} /></td>
                  <td className="px-5 py-3 font-serif text-[20px]">{r.pub ? r.opens : "—"}</td>
                  <td className="px-5 py-3 text-black/60">{fmtDate(r.lastOpened)}</td>
                  <td className="px-5 py-3 text-black/60">{r.owner || r.ownerEmail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
