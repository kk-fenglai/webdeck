import { BookOpen, Clock, FolderOpen, LayoutDashboard, Settings, Users, type LucideIcon } from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  match: (path: string, search: URLSearchParams) => boolean;
  /** The row ends in a button that makes a new project. */
  creates?: boolean;
};

const under = (base: string) => (path: string) => path === base || path.startsWith(base + "/");
const homeView = (view: string | null) => (path: string, search: URLSearchParams) =>
  path === "/home" && (search.get("view") ?? null) === view;

/** The top of the sidebar. */
export const NAV: NavItem[] = [
  { href: "/home?view=mine", label: "我的工程", icon: FolderOpen, match: homeView("mine"), creates: true },
  { href: "/home", label: "最近", icon: Clock, match: homeView(null) },
  { href: "/home?view=shared", label: "分享给我的", icon: Users, match: homeView("shared") },
  { href: "/knowledge", label: "知识库", icon: BookOpen, match: under("/knowledge") },
];

/** The bottom of the sidebar, above the account. */
export const ACCOUNT_NAV: NavItem[] = [
  { href: "/dashboard", label: "看板", icon: LayoutDashboard, match: under("/dashboard") },
  { href: "/settings", label: "设置", icon: Settings, match: under("/settings") },
];
