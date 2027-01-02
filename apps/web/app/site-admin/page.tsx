import Link from "next/link";
import { notFound } from "next/navigation";
import { Stat, Tabs } from "@/components/ui";
import { getI18n, getTimeZone } from "@/lib/i18n/server";
import { dollars } from "@/lib/receipt";
import { currentSiteAdminUser, hasSiteAdmin2FA } from "@/lib/site-admin";
import { getSiteAdminAiCost, getSiteAdminBilling, getSiteAdminLogs, getSiteAdminOverview, searchSiteAdminUsers } from "@/lib/site-admin-data";
import { OtpGate } from "./otp-gate";

export const dynamic = "force-dynamic";

type TabKey = "overview" | "users" | "billing" | "ai-cost" | "logs";

function parseTab(raw: string | string[] | undefined): TabKey {
  if (raw === "users" || raw === "billing" || raw === "ai-cost" || raw === "logs") return raw;
  return "overview";
}

export default async function SiteAdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await currentSiteAdminUser();
  if (!user) notFound();

  const verified = await hasSiteAdmin2FA(user);
  if (!verified) return <OtpGate email={user.email} />;

  const params = await searchParams;
  const tab = parseTab(params.tab);
  const q = typeof params.q === "string" ? params.q : "";
  const [{ t, fmtDate }, timeZone] = await Promise.all([getI18n(), getTimeZone()]);

  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: t("总览@siteadmin") },
    { key: "users", label: t("用户@siteadmin") },
    { key: "billing", label: t("收款") },
    { key: "ai-cost", label: t("AI 成本") },
    { key: "logs", label: t("操作记录") },
  ];

  return (
    <div>
      <Tabs base="/site-admin" current={tab} tabs={tabs} />

      {tab === "overview" && <OverviewSection t={t} />}
      {tab === "users" && <UsersSection q={q} t={t} fmtDate={fmtDate} />}
      {tab === "billing" && <BillingSection t={t} fmtDate={fmtDate} />}
      {tab === "ai-cost" && <AiCostSection timeZone={timeZone} t={t} />}
      {tab === "logs" && <LogsSection t={t} fmtDate={fmtDate} />}
    </div>
  );
}

async function OverviewSection({ t }: { t: (s: string) => string }) {
  const data = await getSiteAdminOverview();
  return (
    <div className="grid grid-cols-2 gap-6 sm:grid-cols-3">
      <Stat value={data.totalUsers.toLocaleString("en-US")} label={t("用户总数")} />
      <Stat value={data.newUsers7d.toLocaleString("en-US")} label={t("近 7 天新注册")} />
      <Stat value={data.newUsers30d.toLocaleString("en-US")} label={t("近 30 天新注册")} />
      <Stat value={dollars(data.totalTopupMicros)} label={t("充值总额")} />
      <Stat value={dollars(data.totalChargeMicros)} label={t("花费总额")} />
    </div>
  );
}

async function UsersSection({
  q,
  t,
  fmtDate,
}: {
  q: string;
  t: (s: string) => string;
  fmtDate: (d: Date | string | null | undefined, withTime?: boolean) => string;
}) {
  const { users: rows, hasMore } = await searchSiteAdminUsers(q);
  return (
    <div className="space-y-6">
      <form method="GET" action="/site-admin" className="flex flex-wrap gap-2">
        <input type="hidden" name="tab" value="users" />
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder={t("按邮箱或名字搜索")}
          aria-label={t("按邮箱或名字搜索")}
          className="input max-w-[360px]"
        />
        <button type="submit" className="btn-primary h-10 px-5">
          {t("搜索")}
        </button>
      </form>

      {hasMore && (
        <p className="text-[13px] text-muted">{t("仅显示最新 50 位用户，请搜索查看更多")}</p>
      )}

      {rows.length === 0 ? (
        <p className="text-[14px] text-muted">{t("暂无数据")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[14px]">
            <thead>
              <tr className="border-b border-line text-[13px] text-muted">
                <th className="py-2 pr-4 font-normal">{t("邮箱")}</th>
                <th className="py-2 pr-4 font-normal">{t("状态")}</th>
                <th className="py-2 pr-4 font-normal">{t("套餐")}</th>
                <th className="py-2 pr-4 text-right font-normal">{t("余额")}</th>
                <th className="py-2 pr-4 text-right font-normal">{t("项目数")}</th>
                <th className="py-2 font-normal">{t("注册时间")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((u) => (
                <tr key={u.id} className="align-top">
                  <td className="py-3 pr-4">
                    <Link href={`/site-admin/users/${u.id}`} className="link font-medium text-text wrap-anywhere">
                      {u.email ?? u.id}
                    </Link>
                    {u.name && <div className="text-[12px] text-muted">{u.name}</div>}
                  </td>
                  <td className="whitespace-nowrap py-3 pr-4">
                    <span className="pill">{u.suspendedAt ? t("已停用") : t("正常")}</span>
                  </td>
                  <td className="whitespace-nowrap py-3 pr-4">
                    <span className="pill">{u.plan === "paid" ? t("付费") : t("免费")}</span>
                  </td>
                  <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">{dollars(u.balanceMicros, 4)}</td>
                  <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">{u.deckCount}</td>
                  <td className="whitespace-nowrap py-3 text-muted">{fmtDate(u.createdAt, false)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

async function BillingSection({
  t,
  fmtDate,
}: {
  t: (s: string) => string;
  fmtDate: (d: Date | string | null | undefined, withTime?: boolean) => string;
}) {
  const data = await getSiteAdminBilling();
  return (
    <div className="space-y-10">
      <div className="grid grid-cols-2 gap-6 sm:grid-cols-3">
        <Stat value={dollars(data.summary.totalBalanceMicros)} label={t("余额汇总")} />
        <Stat value={data.summary.positiveBalanceUsers.toLocaleString("en-US")} label={t("正余额用户")} />
        <Stat value={data.summary.negativeBalanceUsers.toLocaleString("en-US")} label={t("负余额用户")} />
        <Stat value={dollars(data.summary.totalTopupMicros)} label={t("充值总额")} />
        <Stat value={dollars(data.summary.totalRefundMicros)} label={t("退款总额")} />
        <Stat
          value={`${data.summary.totalManualAdjustmentMicros > 0 ? "+" : ""}${dollars(data.summary.totalManualAdjustmentMicros)}`}
          label={t("人工调账")}
        />
      </div>

      <section className="space-y-3">
        <h2 className="text-[16px] font-semibold text-text">{t("充值记录")}</h2>
        {data.topups.length === 0 ? (
          <p className="text-[14px] text-muted">{t("暂无数据")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead>
                <tr className="border-b border-line text-[13px] text-muted">
                  <th className="py-2 pr-4 font-normal">{t("时间")}</th>
                  <th className="py-2 pr-4 font-normal">{t("用户@siteadmin")}</th>
                  <th className="py-2 pr-4 text-right font-normal">{t("金额")}</th>
                  <th className="py-2 text-right font-normal">{t("余额")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.topups.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="whitespace-nowrap py-3 pr-4 text-muted">{fmtDate(row.createdAt)}</td>
                    <td className="py-3 pr-4">
                      <Link href={`/site-admin/users/${row.userId}`} className="link wrap-anywhere">
                        {row.email ?? row.userId}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">+{dollars(row.micros, 4)}</td>
                    <td className="whitespace-nowrap py-3 text-right tabular-nums">{dollars(row.balanceAfter, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-[16px] font-semibold text-text">{t("退款记录")}</h2>
        {data.refunds.length === 0 ? (
          <p className="text-[14px] text-muted">{t("暂无数据")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead>
                <tr className="border-b border-line text-[13px] text-muted">
                  <th className="py-2 pr-4 font-normal">{t("时间")}</th>
                  <th className="py-2 pr-4 font-normal">{t("用户@siteadmin")}</th>
                  <th className="py-2 pr-4 text-right font-normal">{t("金额")}</th>
                  <th className="py-2 text-right font-normal">{t("余额")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.refunds.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="whitespace-nowrap py-3 pr-4 text-muted">{fmtDate(row.createdAt)}</td>
                    <td className="py-3 pr-4">
                      <Link href={`/site-admin/users/${row.userId}`} className="link wrap-anywhere">
                        {row.email ?? row.userId}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">
                      {row.micros > 0 ? "+" : ""}
                      {dollars(row.micros, 4)}
                    </td>
                    <td className="whitespace-nowrap py-3 text-right tabular-nums">{dollars(row.balanceAfter, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-[16px] font-semibold text-text">{t("人工调账记录")}</h2>
        {data.manualAdjustments.length === 0 ? (
          <p className="text-[14px] text-muted">{t("暂无数据")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead>
                <tr className="border-b border-line text-[13px] text-muted">
                  <th className="py-2 pr-4 font-normal">{t("时间")}</th>
                  <th className="py-2 pr-4 font-normal">{t("用户@siteadmin")}</th>
                  <th className="py-2 pr-4 font-normal">{t("原因")}</th>
                  <th className="py-2 pr-4 text-right font-normal">{t("金额")}</th>
                  <th className="py-2 text-right font-normal">{t("余额")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.manualAdjustments.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="whitespace-nowrap py-3 pr-4 text-muted">{fmtDate(row.createdAt)}</td>
                    <td className="py-3 pr-4">
                      <Link href={`/site-admin/users/${row.userId}`} className="link wrap-anywhere">
                        {row.email ?? row.userId}
                      </Link>
                    </td>
                    <td className="py-3 pr-4 text-muted">{row.reason}</td>
                    <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">
                      {row.micros > 0 ? "+" : ""}
                      {dollars(row.micros, 4)}
                    </td>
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

async function AiCostSection({ timeZone, t }: { timeZone: string; t: (s: string) => string }) {
  const data = await getSiteAdminAiCost(timeZone, 30);
  return (
    <div className="space-y-10">
      <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
        <Stat value={dollars(data.totals.aiCostMicros, 4)} label={t("AI 实际成本")} />
        <Stat value={dollars(data.totals.customerChargeMicros, 4)} label={t("客户付费")} />
        <Stat value={data.totals.knownCostRuns.toLocaleString("en-US")} label={t("已知成本条数")} />
        <Stat value={data.totals.missingCostRuns.toLocaleString("en-US")} label={t("缺成本条数")} />
      </div>

      <section className="space-y-3">
        <h2 className="text-[16px] font-semibold text-text">{t("按天")}</h2>
        {data.byDay.length === 0 ? (
          <p className="text-[14px] text-muted">{t("暂无数据")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead>
                <tr className="border-b border-line text-[13px] text-muted">
                  <th className="py-2 pr-4 font-normal">{t("日期")}</th>
                  <th className="py-2 pr-4 text-right font-normal">{t("AI 实际成本")}</th>
                  <th className="py-2 pr-4 text-right font-normal">{t("客户付费")}</th>
                  <th className="py-2 text-right font-normal">{t("缺成本条数")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.byDay.map((row) => (
                  <tr key={row.day}>
                    <td className="whitespace-nowrap py-3 pr-4 tabular-nums">{row.day}</td>
                    <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">{dollars(row.aiCostMicros, 4)}</td>
                    <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">{dollars(row.customerChargeMicros, 4)}</td>
                    <td className="whitespace-nowrap py-3 text-right tabular-nums">
                      {row.missingCostRuns > 0 ? <span className="pill">{row.missingCostRuns}</span> : "0"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-[16px] font-semibold text-text">{t("按用户")}</h2>
        {data.byUser.length === 0 ? (
          <p className="text-[14px] text-muted">{t("暂无数据")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead>
                <tr className="border-b border-line text-[13px] text-muted">
                  <th className="py-2 pr-4 font-normal">{t("用户@siteadmin")}</th>
                  <th className="py-2 pr-4 text-right font-normal">{t("AI 实际成本")}</th>
                  <th className="py-2 pr-4 text-right font-normal">{t("客户付费")}</th>
                  <th className="py-2 text-right font-normal">{t("缺成本条数")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.byUser.map((row) => (
                  <tr key={row.userId}>
                    <td className="py-3 pr-4">
                      {row.userId === "(unknown)" ? (
                        <span className="text-muted">—</span>
                      ) : (
                        <Link href={`/site-admin/users/${row.userId}`} className="link wrap-anywhere">
                          {row.email ?? row.userId}
                        </Link>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">{dollars(row.aiCostMicros, 4)}</td>
                    <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">{dollars(row.customerChargeMicros, 4)}</td>
                    <td className="whitespace-nowrap py-3 text-right tabular-nums">
                      {row.missingCostRuns > 0 ? <span className="pill">{row.missingCostRuns}</span> : "0"}
                    </td>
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

async function LogsSection({
  t,
  fmtDate,
}: {
  t: (s: string) => string;
  fmtDate: (d: Date | string | null | undefined, withTime?: boolean) => string;
}) {
  const rows = await getSiteAdminLogs({ limit: 100 });
  if (rows.length === 0) {
    return <p className="text-[14px] text-muted">{t("暂无数据")}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[14px]">
        <thead>
          <tr className="border-b border-line text-[13px] text-muted">
            <th className="py-2 pr-4 font-normal">{t("时间")}</th>
            <th className="py-2 pr-4 font-normal">{t("操作")}</th>
            <th className="py-2 pr-4 font-normal">{t("目标用户")}</th>
            <th className="py-2 pr-4 font-normal">{t("原因")}</th>
            <th className="py-2 font-normal">{t("操作人")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.id} className="align-top">
              <td className="whitespace-nowrap py-3 pr-4 text-muted">{fmtDate(row.createdAt)}</td>
              <td className="whitespace-nowrap py-3 pr-4">
                <span className="pill">{row.action === "suspend" ? t("停用账号") : t("恢复账号")}</span>
              </td>
              <td className="py-3 pr-4">
                <Link href={`/site-admin/users/${row.targetUserId}`} className="link wrap-anywhere">
                  {row.targetEmail ?? row.targetUserId}
                </Link>
              </td>
              <td className="py-3 pr-4 wrap-anywhere">{row.reason}</td>
              <td className="py-3 text-muted wrap-anywhere">{row.actorEmail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
