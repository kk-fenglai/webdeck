import Link from "next/link";
import { cookies } from "next/headers";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { departments } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { periodFor } from "@/lib/slides/period";
import { InSpace } from "@/components/shell/in-space";
import { getI18n, today } from "@/lib/i18n/server";
import { createReport } from "../actions";
import { NewReportForm } from "./new-report-form";
import { errorInUrl, sentence } from "@/lib/i18n/errors";

export async function generateMetadata() { return { title: (await getI18n()).t("新建幻灯片") }; }
export const dynamic = "force-dynamic";

export default async function NewReport({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const error = errorInUrl(sp.error);
  const { t, lang } = await getI18n();
  const depts = await db.select({ id: departments.id, name: departments.name, cadence: departments.cadence }).from(departments)
    .where(and(eq(departments.orgId, m.org.id), isNull(departments.archivedAt))).orderBy(asc(departments.sortOrder), asc(departments.name));
  const last = (await cookies()).get("report_dept")?.value;
  const now = new Date(await today());
  const options = depts.map((d) => ({ id: d.id, name: d.name, period: periodFor(d.cadence, now) }));

  return (
    <InSpace space={m.org.id}>
      <div>
        <Link href="/home" className="text-[14px] underline-offset-4 hover:underline">{t("← 首页")}</Link>
        <h1 className="mb-8 mt-4 text-[24px] font-normal">{t("新建幻灯片")}</h1>
        {error && <p className="mb-6 note-warn text-[14px]">{sentence(lang, error)}</p>}
        {options.length === 0 ? (
          <p className="mt-8 text-[14px]">{t("还没有部门。请公司管理员先在设置里添加部门。")}</p>
        ) : (
          <NewReportForm action={createReport.bind(null, m.org.id)} departments={options} defaultDepartment={options.some((o) => o.id === last) ? last! : options[0].id} />
        )}
      </div>
    </InSpace>
  );
}
