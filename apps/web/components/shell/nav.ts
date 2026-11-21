import { BookOpen, Clock, FolderOpen, LayoutDashboard, Settings, SquarePen, Users, type LucideIcon } from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  match: (path: string, search: URLSearchParams) => boolean;
};

const under = (base: string) => (path: string) => path === base || path.startsWith(base + "/");
const homeView = (view: string | null) => (path: string, search: URLSearchParams) =>
  path === "/home" && (search.get("view") ?? null) === view;

export const NAV: NavItem[] = [
  { href: "/home#new", label: "新建工程", icon: SquarePen, match: () => false },
  { href: "/home", label: "最近", icon: Clock, match: homeView(null) },
  { href: "/home?view=mine", label: "我的工程", icon: FolderOpen, match: homeView("mine") },
  { href: "/home?view=shared", label: "分享给我的", icon: Users, match: homeView("shared") },
  { href: "/dashboard", label: "看板", icon: LayoutDashboard, match: under("/dashboard") },
  { href: "/knowledge", label: "知识库", icon: BookOpen, match: under("/knowledge") },
  { href: "/settings", label: "设置", icon: Settings, match: under("/settings") },
];
