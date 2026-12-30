import type { T } from "@/lib/i18n/core";
import type { DeckKind } from "@/lib/kinds";
import type { Why } from "@/lib/slides/permissions";

export type ProjectCard = {
  id: string; kind: DeckKind; title: string; theme: string; lang: string;
  updatedAt: Date; ownerId: string; ownerName: string; ownerLeft: boolean; why: Why;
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

/** What each kind is good for, in the words shown wherever one chooses between them. */
export const PROJECT_KIND_NOTES: Record<DeckKind, string> = {
  slides: "适合讲给人听：讲课、汇报、介绍产品。一页一页放映，也能导出 PDF。",
  page: "适合发出去让人自己看：活动介绍、社团介绍、问卷。一整张网页，往下滑着看。",
};

/** What each list is called, what stands over the box in it, and what it says while it is empty. */
export const PROJECT_VIEWS: Record<ProjectView, { name: string; heading: string; empty: string }> = {
  recent: { name: "最近", heading: "今天要做什么？", empty: "还没有工程。在上面说一句要做什么。" },
  mine: { name: "我的工程", heading: "我的工程", empty: "你还没有自己的工程。在上面说一句要做什么。" },
  shared: { name: "分享给我的", heading: "分享给我的", empty: "还没有人分享工程给你。" },
};

export const emptyWords = (view: ProjectView, filter: ProjectFilter): string => (Object.keys(filter).length > 0 ? "没有符合条件的工程。" : PROJECT_VIEWS[view].empty);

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

/** Filed work shows its department, period and whether it was submitted; anything else, whether its link is out. The department is left out when projectOwner names it. */
export function projectSubtitle(card: ProjectCard, t: T): string {
  const named = card.why.via === "department" && card.why.id === card.departmentId;
  if (card.departmentId) return [named ? null : card.department, card.period, t(card.submitted ? "已提交" : "草稿")].filter(Boolean).join(" · ");
  return card.published ? t("已发布 · 打开 {n} 次", { n: card.opens }) : t("草稿");
}

/** At most this many cards are shown after the view and filters are applied. */
export const SHOWN_PROJECTS = 60;

/** Versioned by updatedAt so the browser may cache a cover until the project changes. */
export const coverHref = (card: Pick<ProjectCard, "id" | "updatedAt">) => `/api/projects/${card.id}/cover?v=${card.updatedAt.getTime()}`;

export const projectHref = (card: Pick<ProjectCard, "id" | "kind">): `/${string}` => `/${card.kind === "page" ? "pages" : "slides"}/${card.id}`;

export function parseProjectQuery(sp: Record<string, string | undefined>): { view: ProjectView; filter: ProjectFilter } {
  const view: ProjectView = sp.view === "mine" || sp.view === "shared" ? sp.view : "recent";
  const filter: ProjectFilter = {};
  if (sp.type === "slides") filter.kind = "slides";
  else if (sp.type === "page") filter.kind = "page";
  if (sp.department) filter.departmentId = sp.department;
  const period = sp.period?.trim();
  if (period) filter.period = period;
  return { view, filter };
}
