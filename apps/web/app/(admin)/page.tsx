import Link from "next/link";
import { requireMembership } from "@/lib/tenant";
import { orgDashboard } from "@/lib/analytics";
import { countryName } from "@/lib/notify";
import { Empty, PageHeader, Stat, fmtDate, fmtDuration } from "@/components/ui";

export const metadata = { title: "看板" };
export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const m = await requireMembership();
  const since = new Date(); since.setDate(since.getDate() - 7); since.setHours(0, 0, 0, 0);
  const d = await orgDashboard(m.org.id, since);
  const opened = d.sent.filter((s) => s.opens > 0).length;
  return (
    <>
      <PageHeader eyebrow={m.org.name} title={<>最近 7 天</>} actions={<Link href="/decks/new" className="btn-primary">新建方案</Link>}>
        发出 → 打开 → 跟进。打开率低于 30% 时该换方案，不是换客户。
      </PageHeader>

      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <Stat value={d.sent.length} label="本周发出的方案" />
        <Stat value={opened} label="已被打开" sub={d.sent.length ? `打开率 ${Math.round((opened / d.sent.length) * 100)}%` : undefined} />
        <Stat value={d.sent.length - opened} label="石沉大海" sub="发出后一次也没被打开" />
        <Stat value={d.totals.published} label="累计已发布" sub={`共 ${d.totals.decks} 份方案`} />
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <section className="card">
          <div className="label mb-4">按业务员</div>
          {d.byRep.length === 0 ? <p className="text-[14px] text-black/50">本周还没有人发出方案。</p> : (
            <table className="w-full text-[14px]">
              <thead><tr className="label text-left"><th className="pb-2 font-normal">业务员</th><th className="pb-2 font-normal">发出</th><th className="pb-2 font-normal">打开</th><th className="pb-2 font-normal">未打开</th></tr></thead>
              <tbody>{d.byRep.map((r) => (
                <tr key={r.name} className="border-t border-black/[.06]"><td className="py-2">{r.name}</td><td className="py-2 font-serif text-[18px]">{r.sent}</td><td className="py-2 font-serif text-[18px]">{r.opened}</td><td className="py-2 font-serif text-[18px] text-black/50">{r.unopened}</td></tr>
              ))}</tbody>
            </table>
          )}
        </section>

        <section className="card">
          <div className="label mb-4">客户动态</div>
          {d.feed.length === 0 ? (
            <Empty title="还没有客户打开过方案">发布一份方案，把短链发到 WhatsApp 或邮件里。客户一打开，这里和你的邮箱会同时收到提醒。</Empty>
          ) : (
            <ul className="divide-y divide-black/[.06]">
              {d.feed.map((f) => (
                <li key={f.visit.id} className="flex items-start justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-[14px]"><span className="font-medium">{f.customer || "客户"}</span> 打开了 <Link href={`/decks/${f.deckId}?tab=analytics`} className="underline decoration-black/20 underline-offset-4 hover:decoration-black">{f.title}</Link></div>
                    <div className="mt-0.5 text-[12px] text-black/50">{countryName(f.visit.country)}{f.visit.city ? " · " + f.visit.city : ""} · {f.visit.device} · 停留 {fmtDuration(f.visit.totalDwellMs)}{f.visitor.visits > 1 ? ` · 第 ${f.visitor.visits} 次` : ""} · {f.owner}</div>
                  </div>
                  <div className="shrink-0 font-mono text-[11px] uppercase text-black/40">{fmtDate(f.visit.startedAt)}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
