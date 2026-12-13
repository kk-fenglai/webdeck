import type { T } from "@/lib/i18n/core";
import type { DeckKind } from "@/lib/kinds";

export type ProjectCard = {
  id: string; kind: DeckKind; title: string; theme: string; lang: string;
  updatedAt: Date; ownerId: string; ownerName: string;
  departmentId: string | null; department: string | null; period: string | null; submitted: boolean;
  published: boolean; opens: number;
};
export type ProjectView = "recent" | "mine" | "shared";
export type ProjectFilter = { kind?: DeckKind; departmentId?: string; period?: string };

export function selectProjects(cards: ProjectCard[], view: ProjectView, me: string, filter: ProjectFilter): ProjectCard[] {
  return cards
    .filter((c) => (view === "mine" ? c.ownerId === me : view === "shared" ? c.ownerId !== me : true))
    .filter((c) => !filter.kind || c.kind === filter.kind)
    .filter((c) => !filter.departmentId || c.departmentId === filter.departmentId)
    .filter((c) => !filter.period || c.period === filter.period)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

export const projectKindLabel = (card: Pick<ProjectCard, "kind">): string => (card.kind === "page" ? "自由页面" : "幻灯片");

/** Filed work shows its department, period and whether it was submitted; anything else, whether its link is out. */
export function projectSubtitle(card: ProjectCard, t: T): string {
  if (card.departmentId) return [card.department, card.period, t(card.submitted ? "已提交" : "草稿")].filter(Boolean).join(" · ");
  return card.published ? t("已发布 · 打开 {n} 次", { n: card.opens }) : t("草稿");
}

/** At most this many cards are shown after the view and filters are applied. */
export const SHOWN_PROJECTS = 60;

/** Versioned by updatedAt so the browser may cache a cover until the project changes. */
export const coverHref = (card: Pick<ProjectCard, "id" | "updatedAt">) => `/api/projects/${card.id}/cover?v=${card.updatedAt.getTime()}`;

export const projectHref = (card: Pick<ProjectCard, "id" | "kind">) => `/${card.kind === "page" ? "pages" : "slides"}/${card.id}`;

export function parseProjectQuery(sp: Record<string, string | undefined>): { view: ProjectView; filter: ProjectFilter } {
  const view: ProjectView = sp.view === "mine" || sp.view === "shared" ? sp.view : "recent";
  const filter: ProjectFilter = {};
  // type=report and type=proposal are links from before the slides merge
  if (sp.type === "slides" || sp.type === "report" || sp.type === "proposal") filter.kind = "slides"; // kind-audit:ok
  else if (sp.type === "page") filter.kind = "page";
  if (sp.department) filter.departmentId = sp.department;
  const period = sp.period?.trim();
  if (period) filter.period = period;
  return { view, filter };
}
