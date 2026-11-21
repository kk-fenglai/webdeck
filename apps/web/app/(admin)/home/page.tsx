import { ArrowUp, Plus } from "lucide-react";
import { requireMembership } from "@/lib/tenant";
import { getI18n } from "@/lib/i18n/server";
import { loadProjects } from "@/lib/projects-query";
import { parseProjectQuery, selectProjects } from "@/lib/projects";
import { HomeHero } from "@/components/home/home-hero";
import { ProjectFilters } from "@/components/home/project-filters";
import { ProjectGrid } from "@/components/home/project-grid";

export async function generateMetadata() { return { title: (await getI18n()).t("最近") }; }
export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const { t } = await getI18n();
  const { view, filter } = parseProjectQuery(sp);
  const all = await loadProjects(m);
  const cards = selectProjects(all, view, m.user.id, filter);

  const departments = new Map<string, string>();
  const periods = new Set<string>();
  for (const c of all) {
    if (c.status.kind !== "report") continue;
    if (c.status.departmentId && c.status.department) departments.set(c.status.departmentId, c.status.department);
    if (c.status.period) periods.add(c.status.period);
  }

  return (
    <>
      <HomeHero title={t("今天要做什么？")}>
        <div id="new" className="composer-shadow flex h-12 scroll-mt-8 items-center gap-2 rounded-[28px] border border-line bg-background pl-2 pr-2 lg:h-[52px]">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted"><Plus size={24} /></span>
          <span className="min-w-0 flex-1 truncate text-[17px] text-placeholder">{t("说一句要做什么…")}</span>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-send text-background"><ArrowUp size={20} /></span>
        </div>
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
