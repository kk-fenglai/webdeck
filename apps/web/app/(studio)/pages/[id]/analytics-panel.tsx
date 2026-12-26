import type { publications } from "@/lib/db/schema";
import { pageAnalytics } from "@/lib/analytics";
import { getI18n } from "@/lib/i18n/server";
import { AlertRecord } from "@/app/(studio)/slides/[id]/alert-record";
import { Empty, Stat } from "@/app/(studio)/slides/[id]/analytics-panel";

/** The page studio's "谁看了" panel: opens, total time and deepest scroll of the public link, then each recent open and the record of alerts. */
export async function PageAnalyticsPanel({ pub }: { pub: typeof publications.$inferSelect | null }) {
  const { t, fmtDate, fmtDuration } = await getI18n();
  if (!pub) return <div className="px-4"><Empty title={t("发布后这里会显示谁看了")}>{t("每次打开、看了多久、往下看到哪里。")}</Empty></div>;
  const a = await pageAnalytics(pub.id);
  if (a.summary.visits === 0) return <div className="px-4"><Empty title={t("还没有人打开过")}>{t("把链接发出去之后回来看。你和同事自己打开不计入。")}</Empty></div>;
  return (
    <div className="space-y-6 px-4 pb-4 text-sm">
      <div className="grid grid-cols-3 gap-x-4">
        <Stat value={a.summary.visits} label={t("打开次数")} />
        <Stat value={fmtDuration(a.summary.totalDwell)} label={t("总停留")} />
        <Stat value={`${a.summary.maxScroll}%`} label={t("最深滚动")} />
      </div>
      <section>
        <div className="label mb-2">{t("时间线")}</div>
        <ul className="divide-y divide-line">
          {a.recent.map((v) => (
            <li key={v.id} className="py-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xs tabular-nums text-muted">{fmtDate(v.startedAt)}</span>
                <span className="font-semibold tabular-nums">{fmtDuration(v.dwell)}</span>
              </div>
              <div className="mt-0.5 flex items-baseline justify-between gap-3 text-xs text-muted">
                <span className="min-w-0 truncate">{v.email ?? t("未留邮箱")}</span>
                <span className="shrink-0 tabular-nums">{t("滚动 {n}%", { n: v.scroll })}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <AlertRecord publicationId={pub.id} />
    </div>
  );
}
