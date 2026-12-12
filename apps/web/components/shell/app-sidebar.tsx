"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ChevronDown, PanelLeft, SquarePen } from "lucide-react";
import { useT } from "@/components/i18n";
import { NAV } from "./nav";
import { NewProjectButton, NewProjectDialog } from "./new-project";

export const DRAWER_EVENT = "shell:drawer";
const COLLAPSE_KEY = "webdeck.sidebar.collapsed";
const COLLAPSE_EVENT = "shell:collapse";

function subscribeCollapsed(cb: () => void) {
  window.addEventListener(COLLAPSE_EVENT, cb);
  return () => window.removeEventListener(COLLAPSE_EVENT, cb);
}
function readCollapsed() {
  try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; }
}

type Props = {
  org: { name: string };
  user: { name: string; email: string; role: string };
  logout: () => void | Promise<void>;
};

function SidebarBody({ org, user, logout, onCollapse, onNavigate }: Props & { onCollapse?: () => void; onNavigate?: () => void }) {
  const t = useT();
  const path = usePathname();
  const search = useSearchParams();
  const [orgOpen, setOrgOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const display = user.name || user.email;

  return (
    <>
      <div className="relative flex h-[52px] shrink-0 items-center justify-between px-4">
        <button type="button" onClick={() => setOrgOpen((v) => !v)} aria-expanded={orgOpen}
          className="flex h-8 items-center gap-1 rounded-lg px-2 text-base font-semibold hover:bg-hover">
          WebDeck <ChevronDown size={16} />
        </button>
        {onCollapse && (
          <button type="button" onClick={onCollapse} aria-label={t("收起侧边栏")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover">
            <PanelLeft size={18} />
          </button>
        )}
        {orgOpen && (
          <div className="absolute left-4 top-[46px] z-10 min-w-[180px] rounded-2xl border border-line bg-background p-3">
            <div className="text-xs text-muted">{t("组织")}</div>
            <div className="mt-0.5 truncate text-sm font-medium">{org.name}</div>
          </div>
        )}
      </div>
      <nav className="flex flex-col gap-0.5 px-3 pt-2">
        <NewProjectButton onOpen={onNavigate} className="flex h-9 items-center gap-1.5 rounded-[10px] px-2.5 text-left text-sm tracking-[-0.15px] hover:bg-hover">
          <SquarePen size={18} className="shrink-0" />
          <span className="truncate">{t("新建工程")}</span>
        </NewProjectButton>
        {NAV.map((n) => {
          const on = n.match(path, search);
          const Icon = n.icon;
          return (
            <Link key={n.href} href={n.href} onClick={onNavigate} aria-current={on ? "page" : undefined}
              className={`flex h-9 items-center gap-1.5 rounded-[10px] px-2.5 text-sm tracking-[-0.15px] hover:bg-hover ${on ? "bg-hover" : ""}`}>
              <Icon size={18} className="shrink-0" />
              <span className="truncate">{t(n.label)}</span>
            </Link>
          );
        })}
      </nav>
      <div className="relative mt-auto border-t border-line p-5">
        {userOpen && (
          <div className="absolute inset-x-5 bottom-[calc(100%-8px)] z-10 rounded-2xl border border-line bg-background p-1.5">
            <Link href="/settings/account" onClick={() => { setUserOpen(false); onNavigate?.(); }}
              className="flex h-9 w-full items-center rounded-full px-3 text-sm hover:bg-hover">{t("个人账号")}</Link>
            <form action={logout}>
              <button type="submit" className="flex h-9 w-full items-center rounded-full px-3 text-sm hover:bg-hover">{t("退出")}</button>
            </form>
          </div>
        )}
        <button type="button" onClick={() => setUserOpen((v) => !v)} aria-expanded={userOpen}
          className="flex w-full items-center gap-3 rounded-full text-left hover:bg-hover">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-line text-sm font-medium">
            {display.trim().charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-medium">{display}</span>
            <span className="block text-xs text-muted">{t(user.role === "admin" ? "管理员" : "业务员")}</span>
          </span>
        </button>
      </div>
    </>
  );
}

export function AppSidebar(props: Props) {
  const t = useT();
  const path = usePathname();
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawer = drawerPath === path;

  useEffect(() => {
    const open = () => setDrawerPath(path);
    window.addEventListener(DRAWER_EVENT, open);
    return () => window.removeEventListener(DRAWER_EVENT, open);
  }, [path]);

  const setCollapse = (v: boolean) => {
    try { localStorage.setItem(COLLAPSE_KEY, v ? "1" : "0"); } catch {}
    window.dispatchEvent(new Event(COLLAPSE_EVENT));
  };

  return (
    <>
      <NewProjectDialog />
      {collapsed ? (
        <button type="button" onClick={() => setCollapse(false)} aria-label={t("展开侧边栏")}
          className="fixed left-3 top-[10px] z-20 hidden h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover lg:flex">
          <PanelLeft size={18} />
        </button>
      ) : (
        <aside className="hidden h-full w-[260px] shrink-0 flex-col border-r border-line bg-sidebar lg:flex">
          <SidebarBody {...props} onCollapse={() => setCollapse(true)} />
        </aside>
      )}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label={t("关闭")} onClick={() => setDrawerPath(null)} className="absolute inset-0 bg-line-strong" />
          <aside className="absolute inset-y-0 left-0 flex w-[260px] max-w-[85vw] flex-col border-r border-line bg-sidebar">
            <SidebarBody {...props} onNavigate={() => setDrawerPath(null)} />
          </aside>
        </div>
      )}
    </>
  );
}
