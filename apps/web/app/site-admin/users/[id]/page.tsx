import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, Stat } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { dollars } from "@/lib/receipt";
import { currentSiteAdminUser, hasSiteAdmin2FA, isSiteAdminEmail } from "@/lib/site-admin";
import { getSiteAdminUserDetail } from "@/lib/site-admin-data";
import { OtpGate } from "../../otp-gate";
import { SuspendControls } from "./suspend-controls";

export const dynamic = "force-dynamic";

export default async function SiteAdminUserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await currentSiteAdminUser();
  if (!admin) notFound();

  const verified = await hasSiteAdmin2FA(admin);
  if (!verified) return <OtpGate email={admin.email} />;

  const { id } = await params;
  const [detail, { lang, t, fmtDate }] = await Promise.all([getSiteAdminUserDetail(id), getI18n()]);
  if (!detail) notFound();

  const { user, recentCharges, logs } = detail;
  const suspended = Boolean(user.suspendedAt);
  const canManageStatus = user.id !== admin.id && !isSiteAdminEmail(user.email);

  return (
    <div className="space-y-8">
      <div>
        <Link href="/site-admin?tab=users" className="link text-[14px] text-muted">
          ← {t("返回用户列表")}
        </Link>
      </div>

      <PageHeader title={user.email ?? user.id} eyebrow={user.name ?? undefined} />

      <div className="grid grid-cols-2 gap-6 sm:grid-cols-5">
        <Stat value={suspended ? t("已停用") : t("正常")} label={t("状态")} />
        <Stat value={fmtDate(user.createdAt, false)} label={t("注册时间")} />
        <Stat value={user.plan === "paid" ? t("付费") : t("免费")} label={t("套餐")} />
        <Stat value={dollars(user.balanceMicros, 4)} label={t("余额")} />
        <Stat value={user.deckCount.toLocaleString("en-US")} label={t("项目数")} />
      </div>

      {suspended && (
        <div className="card space-y-2 text-[14px]">
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            <div>
              <span className="text-muted">{t("停用时间")}{lang === "zh" ? "：" : ": "}</span>
              <span>{fmtDate(user.suspendedAt)}</span>
            </div>
            {user.suspendedByEmail && (
              <div>
                <span className="text-muted">{t("操作人")}{lang === "zh" ? "：" : ": "}</span>
                <span className="wrap-anywhere">{user.suspendedByEmail}</span>
              </div>
            )}
          </div>
          {user.suspendedReason && (
            <div>
              <span className="text-muted">{t("停用原因")}{lang === "zh" ? "：" : ": "}</span>
              <span className="wrap-anywhere">{user.suspendedReason}</span>
            </div>
          )}
        </div>
      )}

      {canManageStatus && <SuspendControls userId={user.id} suspended={suspended} />}

      <section className="space-y-3">
        <h2 className="text-[16px] font-semibold text-text">{t("操作记录")}</h2>
        {logs.length === 0 ? (
          <p className="text-[14px] text-muted">{t("暂无数据")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead>
                <tr className="border-b border-line text-[13px] text-muted">
                  <th className="py-2 pr-4 font-normal">{t("时间")}</th>
                  <th className="py-2 pr-4 font-normal">{t("操作")}</th>
                  <th className="py-2 pr-4 font-normal">{t("原因")}</th>
                  <th className="py-2 font-normal">{t("操作人")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {logs.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="whitespace-nowrap py-3 pr-4 text-muted">{fmtDate(row.createdAt)}</td>
                    <td className="whitespace-nowrap py-3 pr-4">
                      <span className="pill">{row.action === "suspend" ? t("停用账号") : t("恢复账号")}</span>
                    </td>
                    <td className="py-3 pr-4 wrap-anywhere">{row.reason}</td>
                    <td className="py-3 text-muted wrap-anywhere">{row.actorEmail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-[16px] font-semibold text-text">{t("最近花费")}</h2>
        {recentCharges.length === 0 ? (
          <p className="text-[14px] text-muted">{t("暂无数据")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead>
                <tr className="border-b border-line text-[13px] text-muted">
                  <th className="py-2 pr-4 font-normal">{t("时间")}</th>
                  <th className="py-2 pr-4 text-right font-normal">{t("金额")}</th>
                  <th className="py-2 text-right font-normal">{t("余额")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {recentCharges.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap py-3 pr-4 text-muted">
                      {fmtDate(row.createdAt)}
                      {row.refunded && <span className="pill ml-2">{t("已退回")}</span>}
                    </td>
                    <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">{dollars(row.micros, 4)}</td>
                    <td className="whitespace-nowrap py-3 text-right tabular-nums">{dollars(row.balanceAfter, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
