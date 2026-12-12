import type { T } from "@/lib/i18n/core";

export type ProjectCard = {
  id: string; kind: "report" | "proposal" | "page"; title: string; theme: string; lang: string;
  updatedAt: Date; ownerId: string; ownerName: string;
  status:
    | { kind: "proposal"; published: boolean; opens: number }
    | { kind: "report"; departmentId: string | null; department: string | null; period: string | null; submitted: boolean };
};
export type ProjectView = "recent" | "mine" | "shared";
export type ProjectFilter = { kind?: "report" | "proposal" | "page"; departmentId?: string; period?: string };

export function selectProjects(cards: ProjectCard[], view: ProjectView, me: string, filter: ProjectFilter): ProjectCard[] {
  const reportOnly = Boolean(filter.departmentId || filter.period);
  return cards
    .filter((c) => (view === "mine" ? c.ownerId === me : view === "shared" ? c.ownerId !== me : true))
    .filter((c) => !filter.kind || c.kind === filter.kind)
    .filter((c) => {
      if (c.status.kind !== "report") return !reportOnly;
      if (filter.departmentId && c.status.departmentId !== filter.departmentId) return false;
      if (filter.period && c.status.period !== filter.period) return false;
      return true;
    })
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/** What a project is called: a deck written with the AI is a web page, and a report once it is filed under a department. */
export function projectKindLabel(card: ProjectCard): string {
  if (card.kind === "page") return "自由页面";
  return card.status.kind === "proposal" ? "方案@kind" : card.status.departmentId ? "汇报@kind" : "网页@kind";
}

export function projectSubtitle(card: ProjectCard, t: T): string {
  const s = card.status;
  if (s.kind === "proposal") return s.published ? t("已发布 · 打开 {n} 次", { n: s.opens }) : t("草稿");
  return [s.department, s.period, t(s.submitted ? "已提交" : "草稿")].filter(Boolean).join(" · ");
}

/** At most this many cards are shown after the view and filters are applied. */
export const SHOWN_PROJECTS = 60;

/** Versioned by updatedAt so the browser may cache a cover until the project changes. */
export const coverHref = (card: Pick<ProjectCard, "id" | "updatedAt">) => `/api/projects/${card.id}/cover?v=${card.updatedAt.getTime()}`;

export const projectHref = (card: Pick<ProjectCard, "id" | "kind">) =>
  card.kind === "report" ? `/reports/${card.id}` : card.kind === "page" ? `/pages/${card.id}` : `/decks/${card.id}`;

export function parseProjectQuery(sp: Record<string, string | undefined>): { view: ProjectView; filter: ProjectFilter } {
  const view: ProjectView = sp.view === "mine" || sp.view === "shared" ? sp.view : "recent";
  const filter: ProjectFilter = {};
  if (sp.type === "report" || sp.type === "proposal" || sp.type === "page") filter.kind = sp.type;
  if (sp.department) filter.departmentId = sp.department;
  const period = sp.period?.trim();
  if (period) filter.period = period;
  return { view, filter };
}
