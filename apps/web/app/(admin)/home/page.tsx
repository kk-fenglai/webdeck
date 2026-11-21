import { cookies } from "next/headers";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { departments as departmentsTable } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { getI18n } from "@/lib/i18n/server";
import { translateMsg } from "@/lib/i18n/core";
import { periodFor, recentPeriods } from "@/lib/reports/period";
import { aiAvailable } from "@/lib/ai/client";
import { loadProjects } from "@/lib/projects-query";
import { parseProjectQuery, selectProjects } from "@/lib/projects";
import { HomeHero } from "@/components/home/home-hero";
import { ProjectFilters } from "@/components/home/project-filters";
import { ProjectGrid } from "@/components/home/project-grid";
import { Composer } from "@/components/home/composer";

const PERIOD_CHOICES = 4;

export async function generateMetadata() { return { title: (await getI18n()).t("最近") }; }
export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const { t, lang } = await getI18n();
  const { view, filter } = parseProjectQuery(sp);
  const [all, depts, jar] = await Promise.all([
    loadProjects(m),
    db.select({ id: departmentsTable.id, name: departmentsTable.name, cadence: departmentsTable.cadence }).from(departmentsTable)
      .where(and(eq(departmentsTable.orgId, m.org.id), isNull(departmentsTable.archivedAt))).orderBy(asc(departmentsTable.sortOrder), asc(departmentsTable.name)),
    cookies(),
  ]);
  const cards = selectProjects(all, view, m.user.id, filter);

  const departments = new Map<string, string>();
  const periods = new Set<string>();
  for (const c of all) {
    if (c.status.kind !== "report") continue;
    if (c.status.departmentId && c.status.department) departments.set(c.status.departmentId, c.status.department);
    if (c.status.period) periods.add(c.status.period);
  }

  const now = new Date();
  const composerDepts = depts.map((d) => ({ id: d.id, name: d.name, period: periodFor(d.cadence, now), periods: recentPeriods(d.cadence, now, PERIOD_CHOICES) }));
  const lastDept = jar.get("report_dept")?.value;
  const defaultKind = jar.get("project_kind")?.value === "proposal" ? "proposal" : "report";

  return (
    <>
      <HomeHero title={t("今天要做什么？")}>
        <Composer
          departments={composerDepts}
          defaultDepartment={composerDepts.some((d) => d.id === lastDept) ? lastDept! : null}
          defaultKind={defaultKind}
          aiAvailable={aiAvailable()}
        />
        {sp.error && <p className="note-warn mt-3">{translateMsg(lang, sp.error)}</p>}
      </HomeHero>
      <ProjectFilters
        query={{ view: sp.view, type: sp.type, department: sp.department, period: sp.period }}
        departments={[...departments].map(([id, name]) => ({ id, name }))}
        periods={[...periods].sort().reverse()}
      />
      <ProjectGrid cards={cards} brand={{ primary: m.org.brand.primary, secondary: m.org.brand.secondary }} />
    </>
  );
}
