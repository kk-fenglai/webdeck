import type { ReactNode } from "react";
import type { decks, publications } from "@/lib/db/schema";
import { deckAnalytics } from "@/lib/analytics";
import { TOO_MANY } from "@/lib/alert-reasons";
import { actionLabel } from "@/lib/notify";
import { robotReason } from "@/lib/webhook";
import { countryLabel, deviceLabel } from "@/lib/i18n/core";
import { msg, sentence } from "@/lib/i18n/errors";
import { getI18n } from "@/lib/i18n/server";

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
    <div className="space-y-6 text-sm">
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        <Stat value={a.summary.visits} label={t("打开次数")} sub={t("{n} 台设备", { n: a.summary.visitors })} />
        <Stat value={fmtDuration(a.summary.avgDwell)} label={t("平均停留")} />
        <Stat value={fmtDate(a.summary.lastOpened)} label={t("最近打开")} sub={t("首次 {d}", { d: fmtDate(a.summary.firstOpened) })} />
        <Stat value={a.clicks.reduce((s, c) => s + c.n, 0)} label={t("按钮点击")} sub={a.clicks.map((c) => `${t(actionLabel(c.action))} ${c.n}`).join(" · ") || t("无")} />
      </div>

      <section>
        <div className="label mb-2">{t("每页平均停留 · 客户在意什么")}</div>
        <ol className="flex flex-col gap-0.5">
          {Array.from({ length: Math.max(slideTitles.length, a.perSlide.length) }, (_, i) => i + 1).map((n) => {
            const s = a.perSlide.find((p) => p.slide === n);
            return (
              <li key={n} data-slide={n} className="grid grid-cols-[16px_1fr_auto] items-center gap-2.5 rounded-[10px] px-2 py-1.5 aria-[current=true]:bg-surface">
                <span className="text-right text-xs tabular-nums text-muted">{n}</span>
                <div className="min-w-0"><div className="truncate">{slideName(n)}</div><div className="bar mt-1"><i style={{ width: `${s ? Math.max(2, (s.avg / maxDwell) * 100) : 0}%` }} /></div></div>
                <div className="text-right"><div className="font-semibold tabular-nums">{s ? fmtDuration(s.avg) : "—"}</div><div className="text-xs text-muted">{s ? t("{n} 次", { n: s.views }) : t("未到")}</div></div>
              </li>
            );
          })}
        </ol>
      </section>

      <section>
        <div className="label mb-2">{t("时间线")}</div>
        <ul className="divide-y divide-line">
          {a.recentVisits.map(({ visit, visitor, number }) => {
            const per = dwellByVisit.get(visit.id);
            const top = per ? [...per.entries()].sort((x, y) => y[1] - x[1]).slice(0, 2) : [];
            return (
              <li key={visit.id} className="py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-xs tabular-nums text-muted">{fmtDate(visit.startedAt)}</span>
                  <span className="font-semibold tabular-nums">{fmtDuration(visit.totalDwellMs)}</span>
                </div>
                <div className="mt-1 break-words">{visitor.email ? <span className="font-medium">{visitor.email}</span> : <span>{t("设备 {id}", { id: visitor.vid.slice(0, 6) })}</span>}{visitor.visits > 1 && <span className="ml-2 pill">{t("第 {n} 次", { n: number })}</span>}</div>
                <div className="mt-0.5 text-xs text-muted">{countryLabel(lang, visit.country)}{visit.city ? " · " + visit.city : ""} · {deviceLabel(lang, visit.device)} · {t("来源")} {({ wa: "WhatsApp", em: t("邮件"), qr: t("二维码"), ref: t("外部链接"), direct: t("直接打开") } as Record<string, string>)[visit.source ?? ""] ?? visit.source} · {t("语言")} {visit.deckLang || visit.lang} · {t(visit.mode === "present" ? "放映@visit" : "文章")} · {t("第 {n} 版", { n: visit.version ?? "?" })} · {t("滚动 {n}%", { n: visit.maxScroll })}</div>
                {top.length > 0 && <div className="mt-1 text-xs">{t("停留最久：")}{top.map(([s, d]) => `${slideName(s)} ${fmtDuration(d)}`).join(lang === "en" ? ", " : "，")}</div>}
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <div className="label mb-2">{t("访问者（按设备）")}</div>
        <ul className="divide-y divide-line">
          {a.visitorList.map((v) => (
            <li key={v.id} className="flex items-baseline justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="truncate">{v.email || deviceLabel(lang, v.device)}</div>
                <div className="text-xs text-muted">{countryLabel(lang, v.country)}{v.city ? " · " + v.city : ""} · {fmtDate(v.lastSeenAt)}</div>
              </div>
              <span className="shrink-0 text-xs tabular-nums text-muted">{t("{n} 次", { n: v.visits })}</span>
            </li>
          ))}
        </ul>
        {a.visitorList.length > 1 && <p className="mt-2 text-xs text-muted">{t("同一链接被多台设备打开，可能被转发了。需要时可在「发布与分享」里撤回链接。")}</p>}
      </section>

      <section>
        <div className="label mb-2">{t("提醒记录")}</div>
        {a.alerts.length === 0 ? <p className="text-xs text-muted">{t("暂无")}</p> : (
          <ul className="space-y-1 text-xs">{a.alerts.map((n) => {
            const reason = robotReason(n.channel, n.error);
            return (
              <li key={n.id} className="flex justify-between gap-3"><span className="min-w-0 break-words">{t(({ first_open: "首次打开", repeat_open: "再次打开", click: "按钮点击" } as Record<string, string>)[n.kind])} · {n.channel}{n.status === "failed" ? ` · ${n.error ? `${t("失败")}: ${reason ? sentence(lang, msg(reason)) : n.error}` : t("发送失败")}` : n.status === "skipped" ? ` · ${n.error === TOO_MANY ? t("一小时内提醒太多，没有发送") : t("已合并")}` : ""}</span><span className="shrink-0 text-muted">{fmtDate(n.createdAt)}</span></li>
            );
          })}</ul>
        )}
      </section>
      <p className="text-xs text-muted">{t("幻灯片「{title}」· 停留时长按页面切换和切后台事件计算，误差约 1–2 秒。", { title: deck.title })}</p>
    </div>
  );
}

export function Stat({ value, label, sub }: { value: ReactNode; label: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[17px] font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted">{label}</div>
      {sub && <div className="mt-0.5 break-words text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Empty({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="pt-2">
      <div className="text-sm font-semibold">{title}</div>
      <p className="mt-1 text-sm text-muted">{children}</p>
    </div>
  );
}
