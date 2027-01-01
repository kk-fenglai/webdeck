import { requireMembership } from "@/lib/tenant";
import { getI18n } from "@/lib/i18n/server";
import { parseTheme } from "@webdeck/deck";
import { aiState } from "@/lib/ai/client";
import { moneyOf } from "@/lib/charging";
import { loadProjects, withOpens } from "@/lib/projects-query";
import { emptyWords, parseProjectQuery, PROJECT_VIEWS, selectProjects, SHOWN_PROJECTS } from "@/lib/projects";
import { InSpace } from "@/components/shell/in-space";
import { HomeHero } from "@/components/home/home-hero";
import { ProjectFilters } from "@/components/home/project-filters";
import { ProjectGrid } from "@/components/home/project-grid";
import { Composer } from "@/components/home/composer";
import { errorInUrl, sentence } from "@/lib/i18n/errors";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

export async function generateMetadata({ searchParams }: Props) {
  const { view } = parseProjectQuery(await searchParams);
  return { title: (await getI18n()).t(PROJECT_VIEWS[view].name) };
}
export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: Props) {
  const m = await requireMembership();
  const sp = await searchParams;
  const error = errorInUrl(sp.error);
  const { t, lang } = await getI18n();
  const { view, filter } = parseProjectQuery(sp);
  const [all, ai, money] = await Promise.all([loadProjects(m), aiState(), moneyOf(m.user.id, false)]);
  const cards = await withOpens(selectProjects(all, view, m.user.id, filter).slice(0, SHOWN_PROJECTS));

  const departments = new Map<string, string>();
  const periods = new Set<string>();
  for (const c of all) {
    if (c.departmentId && c.department) departments.set(c.departmentId, c.department);
    if (c.period) periods.add(c.period);
  }

  return (
    <InSpace space={m.org.id}>
      <HomeHero title={t(PROJECT_VIEWS[view].heading)}>
        <Composer key={m.user.id} userId={m.user.id} space={m.org.id} ai={ai} money={money} brand={{ primary: m.org.brand.primary, secondary: m.org.brand.secondary }} defaultTheme={parseTheme(m.org.settings.defaultTheme)} />
        {error && <p className="note-warn mt-3">{sentence(lang, error)}</p>}
      </HomeHero>
      <ProjectFilters
        query={{ view: sp.view, type: sp.type, department: sp.department, period: sp.period }}
        departments={[...departments].map(([id, name]) => ({ id, name }))}
        periods={[...periods].sort().reverse()}
      />
      <ProjectGrid cards={cards} empty={emptyWords(view, filter)} />
    </InSpace>
  );
}
