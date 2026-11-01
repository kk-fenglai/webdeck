import type { decks, publications } from "@/lib/db/schema";
import { deckAnalytics } from "@/lib/analytics";
import { actionLabel, countryName } from "@/lib/notify";
import { Empty, Stat, fmtDate, fmtDuration } from "@/components/ui";

type Deck = typeof decks.$inferSelect; type Pub = typeof publications.$inferSelect;

export async function AnalyticsPanel({ deck, pub, slideTitles }: { deck: Deck; pub: Pub | null; slideTitles: string[] }) {
  if (!pub) return <Empty title="发布后这里会显示客户的阅读数据">每次打开、每一页停留多久、从哪个国家、什么设备、点了哪些按钮。</Empty>;
  const a = await deckAnalytics(pub.id);
  if (a.summary.visits === 0) return <Empty title="还没有人打开过">把链接发出去之后回来看。你和同事自己打开不计入。</Empty>;
  const maxDwell = Math.max(1, ...a.perSlide.map((s) => s.avg));
  const slideName = (n: number | null) => (n ? slideTitles[n - 1] ?? `第 ${n} 页` : "—");
  const dwellByVisit = new Map<string, Map<number, number>>();
  for (const r of a.slideByVisit) { if (!dwellByVisit.has(r.visitId)) dwellByVisit.set(r.visitId, new Map()); if (r.slide) dwellByVisit.get(r.visitId)!.set(r.slide, r.dwell); }

  return (
    <div className="space-y-8">
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <Stat value={a.summary.visits} label="打开次数" sub={`${a.summary.visitors} 台设备`} />
        <Stat value={fmtDuration(a.summary.avgDwell)} label="平均停留" />
        <Stat value={fmtDate(a.summary.lastOpened)} label="最近打开" sub={`首次 ${fmtDate(a.summary.firstOpened)}`} />
        <Stat value={a.clicks.reduce((s, c) => s + c.n, 0)} label="按钮点击" sub={a.clicks.map((c) => `${actionLabel(c.action)} ${c.n}`).join(" · ") || "无"} />
      </div>

      <section className="card">
        <div className="label mb-4">每页平均停留 · 客户在意什么</div>
        <ol className="space-y-3">
          {Array.from({ length: Math.max(slideTitles.length, a.perSlide.length) }, (_, i) => i + 1).map((n) => {
            const s = a.perSlide.find((p) => p.slide === n);
            return (
              <li key={n} className="grid grid-cols-[28px_1fr_90px_60px] items-center gap-3 text-[14px]">
                <span className="font-mono text-[12px] text-black/40">{String(n).padStart(2, "0")}</span>
                <div><div className="truncate">{slideName(n)}</div><div className="bar mt-1"><i style={{ width: `${s ? Math.max(2, (s.avg / maxDwell) * 100) : 0}%` }} /></div></div>
                <span className="text-right font-serif text-[18px]">{s ? fmtDuration(s.avg) : "—"}</span>
                <span className="text-right text-[12px] text-black/45">{s ? `${s.views} 次` : "未到"}</span>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="card p-0">
        <div className="label px-5 pt-5">时间线</div>
        <ul className="divide-y divide-black/[.06]">
          {a.recentVisits.map(({ visit, visitor }) => {
            const per = dwellByVisit.get(visit.id);
            const top = per ? [...per.entries()].sort((x, y) => y[1] - x[1]).slice(0, 2) : [];
            return (
              <li key={visit.id} className="grid gap-2 px-5 py-4 md:grid-cols-[150px_1fr_auto]">
                <div className="font-mono text-[12px] uppercase text-black/50">{fmtDate(visit.startedAt)}</div>
                <div className="text-[14px]">
                  <div>{visitor.email ? <span className="font-medium">{visitor.email}</span> : <span>设备 {visitor.vid.slice(0, 6)}</span>}{visitor.visits > 1 && <span className="ml-2 pill bg-black/[.06]">第 {visitor.visits} 次</span>}</div>
                  <div className="mt-0.5 text-[12px] text-black/50">{countryName(visit.country)}{visit.city ? " · " + visit.city : ""} · {visit.device} · 来源 {({ wa: "WhatsApp", em: "邮件", qr: "二维码", ref: "外部链接", direct: "直接打开" } as Record<string, string>)[visit.source ?? ""] ?? visit.source} · 语言 {visit.deckLang || visit.lang} · {visit.mode === "present" ? "放映" : "文章"} · 第 {visit.version} 版</div>
                  {top.length > 0 && <div className="mt-1 text-[12px] text-black/60">停留最久：{top.map(([s, d]) => `${slideName(s)} ${fmtDuration(d)}`).join("，")}</div>}
                </div>
                <div className="text-right"><div className="font-serif text-[20px]">{fmtDuration(visit.totalDwellMs)}</div><div className="text-[12px] text-black/40">滚动 {visit.maxScroll}%</div></div>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <div className="label mb-3">访问者（按设备）</div>
          <table className="w-full text-[13px]">
            <thead><tr className="label text-left"><th className="pb-2 font-normal">设备</th><th className="pb-2 font-normal">地区</th><th className="pb-2 font-normal">次数</th><th className="pb-2 font-normal">最近</th></tr></thead>
            <tbody>{a.visitorList.map((v) => (
              <tr key={v.id} className="border-t border-black/[.06]"><td className="py-2">{v.email || v.device}</td><td className="py-2">{countryName(v.country)}{v.city ? " · " + v.city : ""}</td><td className="py-2">{v.visits}</td><td className="py-2 text-black/50">{fmtDate(v.lastSeenAt)}</td></tr>
            ))}</tbody>
          </table>
          {a.visitorList.length > 1 && <p className="mt-3 text-[12px] text-black/45">同一链接被多台设备打开，可能被转发了。需要时可在「发布与分享」里撤回链接。</p>}
        </section>
        <section className="card">
          <div className="label mb-3">提醒记录</div>
          {a.alerts.length === 0 ? <p className="text-[13px] text-black/50">暂无</p> : (
            <ul className="space-y-1 text-[13px]">{a.alerts.map((n) => (
              <li key={n.id} className="flex justify-between gap-3"><span>{({ first_open: "首次打开", repeat_open: "再次打开", click: "按钮点击" } as Record<string, string>)[n.kind]} · {n.channel}{n.status === "failed" ? ` · 失败：${n.error}` : n.status === "skipped" ? " · 已合并" : ""}</span><span className="text-black/40">{fmtDate(n.createdAt)}</span></li>
            ))}</ul>
          )}
        </section>
      </div>
      <p className="text-[12px] text-black/40">方案「{deck.title}」· 停留时长按页面切换和切后台事件计算，误差约 1–2 秒。</p>
    </div>
  );
}
