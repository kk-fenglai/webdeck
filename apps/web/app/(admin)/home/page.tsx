import Link from "next/link";
import { requireMembership } from "@/lib/tenant";
import { getI18n } from "@/lib/i18n/server";
import { translateMsg } from "@/lib/i18n/core";
import { parseTheme } from "@webdeck/deck";
import { aiAvailable } from "@/lib/ai/client";
import { loadProjects, withOpens } from "@/lib/projects-query";
import { parseProjectQuery, selectProjects, SHOWN_PROJECTS } from "@/lib/projects";
import { HomeHero } from "@/components/home/home-hero";
import { ProjectFilters } from "@/components/home/project-filters";
import { ProjectGrid } from "@/components/home/project-grid";
import { Composer } from "@/components/home/composer";

export async function generateMetadata() { return { title: (await getI18n()).t("最近") }; }
export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const { t, lang } = await getI18n();
  const { view, filter } = parseProjectQuery(sp);
  const all = await loadProjects(m);
  const cards = await withOpens(selectProjects(all, view, m.user.id, filter).slice(0, SHOWN_PROJECTS));

  const departments = new Map<string, string>();
  const periods = new Set<string>();
  for (const c of all) {
    if (c.departmentId && c.department) departments.set(c.departmentId, c.department);
    if (c.period) periods.add(c.period);
  }

  return (
    <>
      <HomeHero title={t("今天要做什么？")}>
        <Composer aiAvailable={aiAvailable()} brand={{ primary: m.org.brand.primary, secondary: m.org.brand.secondary }} defaultTheme={parseTheme(m.org.settings.defaultTheme)} />
        {sp.error && <p className="note-warn mt-3">{translateMsg(lang, sp.error)}</p>}
        <p className="mt-3 px-2 text-right text-[12px] text-muted">
          {t("不用 AI？填写表单新建")}{" "}
          <Link href="/slides/new" className="underline underline-offset-2">{t("幻灯片")}</Link>
        </p>
      </HomeHero>
      <ProjectFilters
        query={{ view: sp.view, type: sp.type, department: sp.department, period: sp.period }}
        departments={[...departments].map(([id, name]) => ({ id, name }))}
        periods={[...periods].sort().reverse()}
      />
      <ProjectGrid cards={cards} />
    </>
  );
}
