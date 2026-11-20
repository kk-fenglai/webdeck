import Link from "next/link";
import { cookies } from "next/headers";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { departments } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { periodFor } from "@/lib/reports/period";
import { getI18n } from "@/lib/i18n/server";
import { translateMsg } from "@/lib/i18n/core";
import { createReport } from "../actions";
import { NewReportForm } from "./new-report-form";

export async function generateMetadata() { return { title: (await getI18n()).t("新建汇报") }; }
export const dynamic = "force-dynamic";

export default async function NewReport({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const { t, lang } = await getI18n();
  const depts = await db.select({ id: departments.id, name: departments.name, cadence: departments.cadence }).from(departments)
    .where(and(eq(departments.orgId, m.org.id), isNull(departments.archivedAt))).orderBy(asc(departments.sortOrder), asc(departments.name));
  const last = (await cookies()).get("report_dept")?.value;
  const now = new Date();
  const options = depts.map((d) => ({ id: d.id, name: d.name, period: periodFor(d.cadence, now) }));

  return (
    <div className="bw border border-black bg-white p-6 text-black lg:p-10">
      <Link href="/reports" className="text-[14px] underline-offset-4 hover:underline">{t("← 汇报")}</Link>
      <h1 className="mt-4 border-b border-black pb-6 text-[32px] font-semibold leading-none">{t("新建汇报")}</h1>
      {sp.error && <p className="mt-6 border border-black p-3 text-[14px]">{translateMsg(lang, sp.error)}</p>}
      {options.length === 0 ? (
        <p className="mt-8 text-[15px]">{t("还没有部门。请公司管理员先在设置里添加部门。")}</p>
      ) : (
        <NewReportForm action={createReport} departments={options} defaultDepartment={options.some((o) => o.id === last) ? last! : options[0].id} />
      )}
    </div>
  );
}
