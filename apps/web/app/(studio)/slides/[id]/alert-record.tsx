import { alertSays } from "@/lib/alert-reasons";
import { linkAlerts } from "@/lib/analytics";
import { msg, sentence } from "@/lib/i18n/errors";
import { getI18n } from "@/lib/i18n/server";

const KINDS: Record<string, string> = { first_open: "首次打开", repeat_open: "再次打开", click: "按钮点击" };
/** An alert that went to no channel has "-", which is not shown. */
const CHANNELS: Record<string, string> = { email: "邮件", wecom: "企业微信", dingtalk: "钉钉" };

/** The alerts of one link, and why one was not sent: in "谁看了" of slides and of free pages, for people who may edit them. */
export async function AlertRecord({ publicationId }: { publicationId: string }) {
  const { t, lang, fmtDate } = await getI18n();
  const alerts = await linkAlerts(publicationId);
  return (
    <section>
      <div className="label mb-2">{t("提醒记录")}</div>
      {alerts.length === 0 ? <p className="text-xs text-muted">{t("暂无")}</p> : (
        <ul className="space-y-1 text-xs">{alerts.map((n) => {
          const parts = [t(KINDS[n.kind]), CHANNELS[n.channel] && t(CHANNELS[n.channel]), n.status !== "sent" && sentence(lang, msg(alertSays(n.channel, n.error)))];
          return <li key={n.id} className="flex justify-between gap-3"><span className="min-w-0 break-words">{parts.filter(Boolean).join(" · ")}</span><span className="shrink-0 text-muted">{fmtDate(n.createdAt)}</span></li>;
        })}</ul>
      )}
    </section>
  );
}
