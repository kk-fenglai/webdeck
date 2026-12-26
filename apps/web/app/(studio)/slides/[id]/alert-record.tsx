import { TOO_MANY } from "@/lib/alert-reasons";
import { linkAlerts } from "@/lib/analytics";
import { msg, sentence } from "@/lib/i18n/errors";
import { getI18n } from "@/lib/i18n/server";
import { robotReason } from "@/lib/webhook";

/** The alerts of one link, and why one was not sent: in "谁看了" of slides and of free pages, for people who may edit them. */
export async function AlertRecord({ publicationId }: { publicationId: string }) {
  const { t, lang, fmtDate } = await getI18n();
  const alerts = await linkAlerts(publicationId);
  return (
    <section>
      <div className="label mb-2">{t("提醒记录")}</div>
      {alerts.length === 0 ? <p className="text-xs text-muted">{t("暂无")}</p> : (
        <ul className="space-y-1 text-xs">{alerts.map((n) => {
          const reason = robotReason(n.channel, n.error);
          return (
            <li key={n.id} className="flex justify-between gap-3"><span className="min-w-0 break-words">{t(({ first_open: "首次打开", repeat_open: "再次打开", click: "按钮点击" } as Record<string, string>)[n.kind])} · {n.channel}{n.status === "failed" ? ` · ${n.error ? `${t("失败")}: ${reason ? sentence(lang, msg(reason)) : n.error}` : t("发送失败")}` : n.status === "skipped" ? ` · ${n.error === TOO_MANY ? t("一小时内提醒太多，没有发送") : t("已合并")}` : ""}</span><span className="shrink-0 text-muted">{fmtDate(n.createdAt)}</span></li>
          );
        })}</ul>
      )}
    </section>
  );
}
