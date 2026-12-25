import Link from "next/link";
import { NewProjectButton } from "@/components/shell/new-project";
import { InSpace } from "@/components/shell/in-space";
import { requireMembership } from "@/lib/tenant";
import { orgDashboard } from "@/lib/analytics";
import { countryLabel, deviceLabel } from "@/lib/i18n/core";
import { getI18n, startOfDayBefore } from "@/lib/i18n/server";
import { Empty, PageHeader, Stat } from "@/components/ui";

export async function generateMetadata() { return { title: (await getI18n()).t("看板") }; }
export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const m = await requireMembership();
  const { t, lang, fmtDate, fmtDuration } = await getI18n();
  const d = await orgDashboard(m.org.id, m.user.id, await startOfDayBefore(7));
  const opened = d.sent.filter((s) => s.opens > 0).length;
  return (
    <InSpace space={m.org.id}>
      <PageHeader eyebrow={m.org.name} title={t("最近 7 天")} actions={<NewProjectButton className="btn-primary">{t("新建工程")}</NewProjectButton>}>
        {t("发出 → 打开 → 跟进。打开率低于 30% 时该改内容，不是换读者。")}
        {m.member.role !== "admin" && <span className="mt-1 block">{t("只统计你能打开的内容。")}</span>}
      </PageHeader>

      <div className="card grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
        <Stat value={d.sent.length} label={t("本周发出的幻灯片")} />
        <Stat value={opened} label={t("已被打开")} sub={d.sent.length ? t("打开率 {n}%", { n: Math.round((opened / d.sent.length) * 100) }) : undefined} />
        <Stat value={d.sent.length - opened} label={t("石沉大海")} sub={t("发出后一次也没被打开")} />
        <Stat value={d.totals.published} label={t("累计已发布")} sub={t("共 {n} 份幻灯片", { n: d.totals.decks })} />
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <section className="card">
          <div className="label mb-4">{t("按业务员")}</div>
          {d.byRep.length === 0 ? <p className="text-[14px] text-muted">{t("本周还没有人发出幻灯片。")}</p> : (
            <table className="w-full text-[14px]">
              <thead><tr className="label text-left"><th className="pb-2 font-normal">{t("业务员")}</th><th className="pb-2 font-normal">{t("发出")}</th><th className="pb-2 font-normal">{t("打开")}</th><th className="pb-2 font-normal">{t("未打开")}</th></tr></thead>
              <tbody>{d.byRep.map((r) => (
                <tr key={r.name} className="border-t border-line"><td className="py-2">{r.name}</td><td className="py-2 text-[16px] font-semibold">{r.sent}</td><td className="py-2 text-[16px] font-semibold">{r.opened}</td><td className="py-2 text-[16px] font-semibold text-muted">{r.unopened}</td></tr>
              ))}</tbody>
            </table>
          )}
        </section>

        <section className="card">
          <div className="label mb-4">{t("客户动态")}</div>
          {d.feed.length === 0 ? (
            <Empty title={t("还没有人打开过幻灯片")}>{t("发布一份幻灯片，把短链发到 WhatsApp 或邮件里。有人一打开，这里和你的邮箱会同时收到提醒。")}</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {d.feed.map((f) => (
                <li key={f.visit.id} className="flex items-start justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-[14px]"><span className="font-medium">{f.customer || t("客户")}</span> {t("打开了")} <Link href={`/slides/${f.deckId}?tab=analytics`} className="link">{f.title}</Link></div>
                    <div className="mt-0.5 text-[12px] text-muted">{countryLabel(lang, f.visit.country)}{f.visit.city ? " · " + f.visit.city : ""} · {deviceLabel(lang, f.visit.device)} · {t("停留 {d}", { d: fmtDuration(f.visit.totalDwellMs) })}{f.visitor.visits > 1 ? " · " + t("第 {n} 次", { n: f.number }) : ""} · {f.owner}</div>
                  </div>
                  <div className="shrink-0 text-[12px] text-muted">{fmtDate(f.visit.startedAt)}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </InSpace>
  );
}
