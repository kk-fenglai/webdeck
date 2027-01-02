import type { T } from "@/lib/i18n/core";
import type { DeckKind } from "@/lib/kinds";
import { publishState } from "@/lib/slides/live";
import type { Why } from "@/lib/slides/permissions";

export type ProjectCard = {
  id: string; kind: DeckKind; title: string; theme: string; lang: string;
  updatedAt: Date; lastOpenedAt?: Date | null; lastEditedAt?: Date | null;
  ownerId: string; ownerName: string; ownerLeft: boolean; why: Why;
  departmentId: string | null; department: string | null; period: string | null; submitted: boolean;
  published: boolean; revoked?: boolean; outdated?: boolean; opens: number;
};
export type ProjectView = "mine" | "shared";
export type ProjectFilter = { kind?: DeckKind; departmentId?: string; period?: string };
export type HomeRoute =
  | { mode: "new" }
  | { mode: "list"; view: ProjectView; filter: ProjectFilter }
  | { mode: "redirect"; to: string };

/** Effective sort timestamp for a user: the later of their last open and last edit, or decks.updatedAt when they have no record yet. */
export function activityTime(card: Pick<ProjectCard, "updatedAt" | "lastOpenedAt" | "lastEditedAt">): number {
  const opened = card.lastOpenedAt?.getTime();
  const edited = card.lastEditedAt?.getTime();
  if (opened !== undefined && edited !== undefined) return Math.max(opened, edited);
  if (opened !== undefined) return opened;
  if (edited !== undefined) return edited;
  return card.updatedAt.getTime();
}

export function selectProjects(cards: ProjectCard[], view: ProjectView, me: string, filter: ProjectFilter): ProjectCard[] {
  return cards
    .filter((c) => (view === "mine" ? c.ownerId === me : c.ownerId !== me))
    .filter((c) => !filter.kind || c.kind === filter.kind)
    .filter((c) => !filter.departmentId || c.departmentId === filter.departmentId)
    .filter((c) => !filter.period || c.period === filter.period)
    .sort((a, b) => (activityTime(b) - activityTime(a)) || (b.updatedAt.getTime() - a.updatedAt.getTime()));
}

export const projectKindLabel = (card: Pick<ProjectCard, "kind">): string => (card.kind === "page" ? "自由页面" : "幻灯片");

/** What each list is called, its page heading, and what it says while empty. */
export const PROJECT_VIEWS: Record<ProjectView, { name: string; heading: string; empty: string }> = {
  mine: { name: "我的项目", heading: "我的项目", empty: "还没有项目。" },
  shared: { name: "分享给我的", heading: "分享给我的", empty: "还没有人分享项目给你。" },
};

export const emptyWords = (view: ProjectView, filter: ProjectFilter): string => (Object.keys(filter).length > 0 ? "没有符合条件的项目。" : PROJECT_VIEWS[view].empty);

function whyWords(why: Exclude<Why, { via: "owner" }>, t: T): string {
  switch (why.via) {
    case "user": return t("分享给你");
    case "department": return why.name;
    case "role": return t(why.role === "admin" ? "管理员都能看" : "业务员都能看");
    case "org": return t("全公司可看");
    case "admin": return t("你是管理员，所以能看到");
  }
}

/** Whose project it is and why one sees it, or null for one's own. */
export function projectOwner({ ownerName: name, ownerLeft, why }: ProjectCard, t: T): { owner: string; why: string } | null {
  if (why.via === "owner") return null;
  const owner = ownerLeft ? (name ? t("{name}（已离开）", { name }) : t("已离开的同事")) : name || t("没填名字的同事");
  return { owner, why: whyWords(why, t) };
}

function linkStatus(card: Pick<ProjectCard, "published" | "revoked" | "outdated" | "opens">, t: T): string {
  switch (publishState(card)) {
    case "outdated": return t("有改动没发布 · 打开 {n} 次", { n: card.opens });
    case "published": return t("已发布 · 打开 {n} 次", { n: card.opens });
    case "revoked": return t("已撤回");
    case "draft": return t("草稿");
  }
}

/** Filed work shows its department, period and submission or link status; anything else shows its link status. The department is left out when projectOwner names it. */
export function projectSubtitle(card: ProjectCard, t: T): string {
  const named = card.why.via === "department" && card.why.id === card.departmentId;
  const status = card.departmentId && card.submitted ? t("已提交") : linkStatus(card, t);
  if (card.departmentId) return [named ? null : card.department, card.period, status].filter(Boolean).join(" · ");
  return status;
}

/** At most this many cards are shown after the view and filters are applied. */
export const SHOWN_PROJECTS = 60;

/** Versioned by updatedAt so the browser may cache a cover until the project changes. */
export const coverHref = (card: Pick<ProjectCard, "id" | "updatedAt">) => `/api/projects/${card.id}/cover?v=${card.updatedAt.getTime()}`;

export const projectHref = (card: Pick<ProjectCard, "id" | "kind">): `/${string}` => `/${card.kind === "page" ? "pages" : "slides"}/${card.id}`;

export function parseProjectQuery(sp: Record<string, string | undefined>): HomeRoute {
  const filter: ProjectFilter = {};
  if (sp.type === "slides") filter.kind = "slides";
  else if (sp.type === "page") filter.kind = "page";
  if (sp.department) filter.departmentId = sp.department;
  const period = sp.period?.trim();
  if (period) filter.period = period;
  if (sp.view === "mine" || sp.view === "shared") return { mode: "list", view: sp.view, filter };
  if (sp.view === "recent" || Object.keys(filter).length > 0) {
    const q = new URLSearchParams({ view: "mine" });
    if (filter.kind) q.set("type", filter.kind);
    if (filter.departmentId) q.set("department", filter.departmentId);
    if (filter.period) q.set("period", filter.period);
    return { mode: "redirect", to: `/home?${q}` };
  }
  return { mode: "new" };
}
