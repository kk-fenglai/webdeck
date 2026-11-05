import type { decks, publications } from "@/lib/db/schema";
import { deckAnalytics } from "@/lib/analytics";
import { actionLabel } from "@/lib/notify";
import { countryLabel, deviceLabel } from "@/lib/i18n/core";
import { getI18n } from "@/lib/i18n/server";
import { Empty, Stat } from "@/components/ui";

type Deck = typeof decks.$inferSelect; type Pub = typeof publications.$inferSelect;

export async function AnalyticsPanel({ deck, pub, slideTitles }: { deck: Deck; pub: Pub | null; slideTitles: string[] }) {
  const { t, lang, fmtDate, fmtDuration } = await getI18n();
  if (!pub) return <Empty title={t("发布后这里会显示客户的阅读数据")}>{t("每次打开、每一页停留多久、从哪个国家、什么设备、点了哪些按钮。")}</Empty>;
  const a = await deckAnalytics(pub.id);
  if (a.summary.visits === 0) return <Empty title={t("还没有人打开过")}>{t("把链接发出去之后回来看。你和同事自己打开不计入。")}</Empty>;
  const maxDwell = Math.max(1, ...a.perSlide.map((s) => s.avg));
  const slideName = (n: number | null) => (n ? slideTitles[n - 1] ?? t("第 {n} 页", { n }) : "—");
  const dwellByVisit = new Map<string, Map<number, number>>();
  for (const r of a.slideByVisit) { if (!dwellByVisit.has(r.visitId)) dwellByVisit.set(r.visitId, new Map()); if (r.slide) dwellByVisit.get(r.visitId)!.set(r.slide, r.dwell); }

  return (
    <div className="space-y-8">
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <Stat value={a.summary.visits} label={t("打开次数")} sub={t("{n} 台设备", { n: a.summary.visitors })} />
        <Stat value={fmtDuration(a.summary.avgDwell)} label={t("平均停留")} />
        <Stat value={fmtDate(a.summary.lastOpened)} label={t("最近打开")} sub={t("首次 {d}", { d: fmtDate(a.summary.firstOpened) })} />
        <Stat value={a.clicks.reduce((s, c) => s + c.n, 0)} label={t("按钮点击")} sub={a.clicks.map((c) => `${t(actionLabel(c.action))} ${c.n}`).join(" · ") || t("无")} />
      </div>

      <section className="card">
        <div className="label mb-4">{t("每页平均停留 · 客户在意什么")}</div>
        <ol className="space-y-3">
          {Array.from({ length: Math.max(slideTitles.length, a.perSlide.length) }, (_, i) => i + 1).map((n) => {
            const s = a.perSlide.find((p) => p.slide === n);
            return (
              <li key={n} className="grid grid-cols-[28px_1fr_90px_60px] items-center gap-3 text-[14px]">
                <span className="font-mono text-[12px] text-ash">{String(n).padStart(2, "0")}</span>
                <div><div className="truncate">{slideName(n)}</div><div className="bar mt-1"><i style={{ width: `${s ? Math.max(2, (s.avg / maxDwell) * 100) : 0}%` }} /></div></div>
                <span className="text-right font-serif text-[18px]">{s ? fmtDuration(s.avg) : "—"}</span>
                <span className="text-right text-[12px] text-ash">{s ? t("{n} 次", { n: s.views }) : t("未到")}</span>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="card p-0">
        <div className="label px-5 pt-5">{t("时间线")}</div>
        <ul className="divide-y divide-line/70">
          {a.recentVisits.map(({ visit, visitor }) => {
            const per = dwellByVisit.get(visit.id);
            const top = per ? [...per.entries()].sort((x, y) => y[1] - x[1]).slice(0, 2) : [];
            return (
              <li key={visit.id} className="grid gap-2 px-5 py-4 md:grid-cols-[150px_1fr_auto]">
                <div className="font-mono text-[12px] uppercase text-ash">{fmtDate(visit.startedAt)}</div>
                <div className="text-[14px]">
                  <div>{visitor.email ? <span className="font-medium">{visitor.email}</span> : <span>{t("设备 {id}", { id: visitor.vid.slice(0, 6) })}</span>}{visitor.visits > 1 && <span className="ml-2 pill">{t("第 {n} 次", { n: visitor.visits })}</span>}</div>
                  <div className="mt-0.5 text-[12px] text-ash">{countryLabel(lang, visit.country)}{visit.city ? " · " + visit.city : ""} · {deviceLabel(lang, visit.device)} · {t("来源")} {({ wa: "WhatsApp", em: t("邮件"), qr: t("二维码"), ref: t("外部链接"), direct: t("直接打开") } as Record<string, string>)[visit.source ?? ""] ?? visit.source} · {t("语言")} {visit.deckLang || visit.lang} · {t(visit.mode === "present" ? "放映" : "文章")} · {t("第 {n} 版", { n: visit.version ?? "?" })}</div>
                  {top.length > 0 && <div className="mt-1 text-[12px] text-body">{t("停留最久：")}{top.map(([s, d]) => `${slideName(s)} ${fmtDuration(d)}`).join(lang === "en" ? ", " : "，")}</div>}
                </div>
                <div className="text-right"><div className="font-serif text-[20px]">{fmtDuration(visit.totalDwellMs)}</div><div className="text-[12px] text-ash">{t("滚动 {n}%", { n: visit.maxScroll })}</div></div>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <div className="label mb-3">{t("访问者（按设备）")}</div>
          <table className="w-full text-[13px]">
            <thead><tr className="label text-left"><th className="pb-2 font-normal">{t("设备")}</th><th className="pb-2 font-normal">{t("地区")}</th><th className="pb-2 font-normal">{t("次数")}</th><th className="pb-2 font-normal">{t("最近")}</th></tr></thead>
            <tbody>{a.visitorList.map((v) => (
              <tr key={v.id} className="border-t border-line"><td className="py-2">{v.email || deviceLabel(lang, v.device)}</td><td className="py-2">{countryLabel(lang, v.country)}{v.city ? " · " + v.city : ""}</td><td className="py-2">{v.visits}</td><td className="py-2 text-ash">{fmtDate(v.lastSeenAt)}</td></tr>
            ))}</tbody>
          </table>
          {a.visitorList.length > 1 && <p className="mt-3 text-[12px] text-ash">{t("同一链接被多台设备打开，可能被转发了。需要时可在「发布与分享」里撤回链接。")}</p>}
        </section>
        <section className="card">
          <div className="label mb-3">{t("提醒记录")}</div>
          {a.alerts.length === 0 ? <p className="text-[13px] text-ash">{t("暂无")}</p> : (
            <ul className="space-y-1 text-[13px]">{a.alerts.map((n) => (
              <li key={n.id} className="flex justify-between gap-3"><span>{t(({ first_open: "首次打开", repeat_open: "再次打开", click: "按钮点击" } as Record<string, string>)[n.kind])} · {n.channel}{n.status === "failed" ? ` · ${t("失败")}: ${n.error}` : n.status === "skipped" ? ` · ${t("已合并")}` : ""}</span><span className="text-ash">{fmtDate(n.createdAt)}</span></li>
            ))}</ul>
          )}
        </section>
      </div>
      <p className="text-[12px] text-ash">{t("方案「{title}」· 停留时长按页面切换和切后台事件计算，误差约 1–2 秒。", { title: deck.title })}</p>
    </div>
  );
}
