"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, MessageSquare, PanelLeft } from "lucide-react";
import { useT } from "@/components/i18n";
import type { PanelKey } from "@/lib/studio-kinds";
import { PageList } from "./page-list";

/**
 * Full-viewport three-pane studio shared by reports and proposals: thin top bar, page list (left),
 * canvas (center), tool panels (right; labels arrive translated). Below 1024px the side panes become drawers. Each pane is
 * mounted once and only moved by CSS, so panel state (chat, drafts) survives opening a drawer.
 */
export function StudioShell({ back, title, subtitle, actions, pages, current, onSelect, assets, canvas, panels, panel, onPanel, composer }: {
  back: { href: string; label: string };
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  pages: string[];
  current: number | null;
  onSelect: (i: number) => void;
  assets?: ReactNode;
  canvas: ReactNode;
  panels: { key: PanelKey; label: string; body: ReactNode }[];
  panel: PanelKey;
  onPanel: (k: PanelKey) => void;
  composer?: ReactNode;
}) {
  const t = useT();
  const [drawer, setDrawer] = useState<"pages" | "tools" | null>(null);
  const active = panels.find((p) => p.key === panel) ?? panels[0];

  useEffect(() => {
    if (!drawer) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawer(null); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [drawer]);

  const iconBtn = "flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-hover";
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background text-text">
      <header className="flex h-[52px] shrink-0 items-center gap-1 border-b border-line px-2">
        <Link href={back.href} aria-label={back.label} title={back.label} className={iconBtn}><ArrowLeft size={20} /></Link>
        <button type="button" onClick={() => setDrawer("pages")} aria-label={t("页面")} aria-expanded={drawer === "pages"} className={`${iconBtn} lg:hidden`}>
          <PanelLeft size={20} />
        </button>
        <div className="ml-1 flex min-w-0 flex-1 items-baseline gap-2">
          <h1 className="truncate text-sm font-semibold">{title}</h1>
          {subtitle && <span className="hidden truncate text-xs text-muted lg:block">{subtitle}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
        <button type="button" onClick={() => setDrawer("tools")} aria-label={t("工具")} aria-expanded={drawer === "tools"} className={`${iconBtn} ml-1 lg:hidden`}>
          <MessageSquare size={20} />
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside aria-label={t("页面")}
          className={`${drawer === "pages" ? "flex" : "hidden"} absolute inset-y-0 left-0 z-20 w-[220px] max-w-[85vw] flex-col border-r border-line bg-sidebar lg:static lg:z-auto lg:flex lg:shrink-0`}>
          <div className="shrink-0 px-5 pb-1.5 pt-4 text-xs text-muted">{t("页面")}</div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <PageList pages={pages} current={current} onSelect={(i) => { onSelect(i); setDrawer(null); }} />
          </div>
          {assets && <div className="max-h-[40%] shrink-0 overflow-y-auto border-t border-line">{assets}</div>}
        </aside>

        <main className="relative flex min-w-0 flex-1 flex-col bg-surface">{canvas}</main>

        <aside aria-label={t("工具")}
          className={`${drawer === "tools" ? "flex" : "hidden"} absolute inset-y-0 right-0 z-20 w-[320px] max-w-[85vw] flex-col border-l border-line bg-background lg:static lg:z-auto lg:flex lg:shrink-0`}>
          <div className="no-scrollbar shrink-0 overflow-x-auto p-3">
            <div className="lang w-max" role="group" aria-label={t("工具")}>
              {panels.map((p) => (
                <button key={p.key} type="button" aria-pressed={p.key === active?.key} onClick={() => onPanel(p.key)}>{p.label}</button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{active?.body}</div>
          {composer && active?.key === "ai" && <div className="shrink-0 p-3">{composer}</div>}
        </aside>
      </div>

      {drawer && <button type="button" aria-label={t("关闭")} onClick={() => setDrawer(null)} className="absolute inset-0 z-10 bg-[rgba(0,0,0,0.2)] lg:hidden" />}
    </div>
  );
}
