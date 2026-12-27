"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Check, ChevronDown, PanelLeft } from "lucide-react";
import { useT } from "@/components/i18n";
import { useMenu } from "@/components/use-menu";
import { switchSpace } from "@/app/(admin)/space-actions";
import { ACCOUNT_NAV, NAV, type NavItem } from "./nav";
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
  /** The space shown, one of `spaces`. */
  space: string;
  spaces: { id: string; name: string; personal: boolean }[];
  user: { name: string; email: string; role: string };
  logout: () => void | Promise<void>;
};

function SidebarBody({ space, spaces, user, logout, onCollapse, onNavigate }: Props & { onCollapse?: () => void; onNavigate?: () => void }) {
  const t = useT();
  const path = usePathname();
  const search = useSearchParams();
  const { open: orgOpen, setOpen: setOrgOpen, box: orgBox, button: orgButton } = useMenu();
  const { open: userOpen, setOpen: setUserOpen, box: userBox, button: userButton } = useMenu();
  const org = spaces.find((s) => s.id === space);
  const several = spaces.length > 1;
  const display = user.name || user.email;

  const row = (n: NavItem) => {
    const on = n.match(path, search);
    const Icon = n.icon;
    return (
      <div key={n.href} className={`flex h-9 shrink-0 items-center rounded-[10px] text-sm tracking-[-0.15px] hover:bg-hover ${on ? "bg-hover" : ""}`}>
        <Link href={n.href} onClick={onNavigate} aria-current={on ? "page" : undefined} className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-[10px] px-2.5">
          <Icon size={18} className="shrink-0" />
          <span className="truncate">{t(n.label)}</span>
        </Link>
        {n.creates && (
          <NewProjectButton label={t("新建工程")} onOpen={onNavigate} className="group flex h-9 shrink-0 items-center rounded-[10px] px-1.5">
            <span className="whitespace-nowrap rounded-full border border-line-strong bg-white px-2.5 py-0.5 text-[13px] group-hover:bg-surface">{t("+ 新建")}</span>
          </NewProjectButton>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="relative flex h-[52px] shrink-0 items-center justify-between px-4">
        <div ref={orgBox} className="contents">
          <button ref={orgButton} type="button" onClick={() => setOrgOpen((v) => !v)} aria-expanded={orgOpen}
            className={`rounded-lg px-2 text-left hover:bg-hover ${several ? "min-w-0 py-0.5" : "h-8"}`}>
            <span className="flex items-center gap-1 text-base font-semibold leading-5">Allpage <ChevronDown size={16} /></span>
            {several && <span className="block truncate text-xs text-muted">{org?.name}</span>}
          </button>
          {orgOpen && (several ? (
            <div className="absolute inset-x-4 top-[46px] z-10 max-h-[60vh] overflow-y-auto rounded-2xl border border-line bg-background p-1.5">
              <div className="px-3 py-1.5 text-xs text-muted">{t("切换空间")}</div>
              {spaces.map((s) => (
                <form key={s.id} action={async () => { await switchSpace(s.id); setOrgOpen(false); onNavigate?.(); }}>
                  <button type="submit" disabled={s.id === space} aria-current={s.id === space ? "true" : undefined}
                    className="flex min-h-9 w-full items-center gap-2 rounded-[10px] px-3 py-1.5 text-left text-sm enabled:hover:bg-hover">
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${s.id === space ? "font-medium" : ""}`}>{s.name}</span>
                      {s.personal && <span className="block text-xs text-muted">{t("个人空间")}</span>}
                    </span>
                    {s.id === space && <Check size={16} className="shrink-0" />}
                  </button>
                </form>
              ))}
            </div>
          ) : (
            <div className="absolute left-4 top-[46px] z-10 min-w-[180px] rounded-2xl border border-line bg-background p-3">
              <div className="text-xs text-muted">{t("组织")}</div>
              <div className="mt-0.5 truncate text-sm font-medium">{org?.name}</div>
            </div>
          ))}
        </div>
        {onCollapse && (
          <button type="button" onClick={onCollapse} aria-label={t("收起侧边栏")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover">
            <PanelLeft size={18} />
          </button>
        )}
      </div>
      <nav className="flex shrink-0 flex-col gap-0.5 px-3 pb-3 pt-2">{NAV.map(row)}</nav>
      <div className="mt-auto flex shrink-0 flex-col gap-0.5 border-t border-line px-3 pb-4 pt-3">
        {ACCOUNT_NAV.map(row)}
        <div ref={userBox} className="relative mt-1.5">
          {userOpen && (
            <div className="absolute inset-x-0 bottom-full z-10 mb-1.5 rounded-2xl border border-line bg-background p-1.5">
              <Link href="/settings/account" onClick={() => { setUserOpen(false); onNavigate?.(); }}
                className="flex h-9 w-full items-center rounded-full px-3 text-sm hover:bg-hover">{t("个人账号")}</Link>
              <form action={logout}>
                <button type="submit" className="flex h-9 w-full items-center rounded-full px-3 text-sm hover:bg-hover">{t("退出")}</button>
              </form>
            </div>
          )}
          <button ref={userButton} type="button" onClick={() => setUserOpen((v) => !v)} aria-expanded={userOpen}
            className="flex w-full items-center gap-3 rounded-full p-1.5 text-left hover:bg-hover">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-line text-sm font-medium">
              {display.trim().charAt(0).toUpperCase()}
            </span>
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-sm font-medium">{display}</span>
              <span className="block text-xs text-muted">{t(user.role === "admin" ? "管理员" : "业务员")}</span>
            </span>
          </button>
        </div>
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
      <NewProjectDialog key={props.space} space={props.space} />
      {collapsed ? (
        <button type="button" onClick={() => setCollapse(false)} aria-label={t("展开侧边栏")}
          className="fixed left-3 top-[10px] z-20 hidden h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover lg:flex">
          <PanelLeft size={18} />
        </button>
      ) : (
        <aside className="hidden h-full w-[260px] shrink-0 flex-col overflow-y-auto border-r border-line bg-sidebar lg:flex">
          <SidebarBody {...props} onCollapse={() => setCollapse(true)} />
        </aside>
      )}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label={t("关闭")} onClick={() => setDrawerPath(null)} className="absolute inset-0 bg-line-strong" />
          <aside className="absolute inset-y-0 left-0 flex w-[260px] max-w-[85vw] flex-col overflow-y-auto border-r border-line bg-sidebar">
            <SidebarBody {...props} onNavigate={() => setDrawerPath(null)} />
          </aside>
        </div>
      )}
    </>
  );
}
