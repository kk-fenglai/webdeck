"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { ArrowLeft, MessageSquare, PanelLeft } from "lucide-react";
import { useT } from "@/components/i18n";
import type { PanelKey } from "@/lib/studio-kinds";
import { createDrawerBack } from "@/lib/ui/drawer-back";
import { PageList, type PageListActions } from "./page-list";

/**
 * Full-viewport three-pane studio shared by reports and proposals: thin top bar, page list (left),
 * canvas (center), tool panels (right; labels arrive translated). Below 1024px the side panes become drawers. Each pane is
 * mounted once and only moved by CSS, so panel state (chat, drafts) survives opening a drawer.
 */
const TOOLS_W = 320;
const TOOLS_W_KEY = "studio-tools-width";
/**
 * On a phone the bar's buttons show their word in place of their icon, over two lines when there are two words. The
 * longest word makes the button's width: the title needs the rest. The icon stays below 360px, where there is no room for words. The buttons are the studios' own: <button><svg/><span>word</span></button>.
 */
const WORDS_ON_PHONE = "min-[360px]:max-sm:[&>button]:px-2 min-[360px]:max-sm:[&>button>svg]:hidden min-[360px]:max-sm:[&>button>span]:inline min-[360px]:max-sm:[&>button>span]:w-min min-[360px]:max-sm:[&>button>span]:break-keep "
  + "min-[360px]:max-sm:[&>button>span]:whitespace-normal min-[360px]:max-sm:[&>button>span]:text-center min-[360px]:max-sm:[&>button>span]:text-[11px] min-[360px]:max-sm:[&>button>span]:leading-3";
const noSubscribe = () => () => {};
/** The tool panel stays between 280px and 60% of the window, so the canvas never disappears. */
const clampToolsW = (w: number) => Math.round(Math.min(Math.max(w, 280), Math.max(280, window.innerWidth * 0.6)));

export function StudioShell({ back, title, subtitle, actions, pages, assets, canvas, panels, panel, onPanel, composer }: {
  back: { href: string; label: string };
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** Slide titles for the left list; left out for a page that has no slides, where the left pane holds only its sources. */
  pages?: { titles: string[]; current: number | null; onSelect: (i: number) => void; actions?: PageListActions };
  assets?: ReactNode;
  /** Given a way to open the tool panels, which a phone keeps in a closed drawer. */
  canvas: ReactNode | ((openTools: () => void) => ReactNode);
  panels: { key: PanelKey; label: string; body: ReactNode }[];
  panel: PanelKey;
  onPanel: (k: PanelKey) => void;
  composer?: ReactNode;
}) {
  const t = useT();
  const [drawer, setDrawer] = useState<"pages" | "tools" | null>(null);
  const hasLeft = Boolean(pages || assets);
  const active = panels.find((p) => p.key === panel) ?? panels[0];
  // The saved width is read without an effect, so the server render and hydration both use the default.
  const saved = useSyncExternalStore(noSubscribe, () => localStorage.getItem(TOOLS_W_KEY), () => null);
  const [draggedW, setToolsW] = useState<number | null>(null);
  const toolsW = draggedW ?? (Number(saved) ? clampToolsW(Number(saved)) : TOOLS_W);
  const [dragging, setDragging] = useState(false);

  function startResize(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  }
  function resize(e: PointerEvent<HTMLDivElement>) {
    if (dragging) setToolsW(clampToolsW(window.innerWidth - e.clientX));
  }
  function endResize() {
    if (!dragging) return;
    setDragging(false);
    localStorage.setItem(TOOLS_W_KEY, String(toolsW));
  }

  const drawerBack = useRef<ReturnType<typeof createDrawerBack> | null>(null);
  useEffect(() => {
    const ctrl = createDrawerBack(window, () => setDrawer(null));
    drawerBack.current = ctrl;
    return () => { ctrl.dispose(); drawerBack.current = null; };
  }, []);

  useEffect(() => {
    if (drawer) drawerBack.current?.onOpen();
    else drawerBack.current?.onClose();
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
        {hasLeft && <button type="button" onClick={() => setDrawer("pages")} aria-label={t("页面")} aria-expanded={drawer === "pages"} className={`${iconBtn} lg:hidden`}>
          <PanelLeft size={20} />
        </button>}
        <div className="ml-1 flex min-w-0 flex-1 items-baseline gap-2">
          <h1 className="truncate text-sm font-semibold">{title}</h1>
          {subtitle && <span className="hidden truncate text-xs text-muted lg:block">{subtitle}</span>}
        </div>
        <div className={`flex shrink-0 items-center gap-1 sm:gap-2 ${WORDS_ON_PHONE}`}>{actions}</div>
        <button type="button" onClick={() => setDrawer("tools")} aria-label={t("工具")} aria-expanded={drawer === "tools"} className="btn-ghost ml-1 h-9 shrink-0 gap-1.5 px-2 sm:px-3 lg:hidden">
          <MessageSquare size={16} className="min-[360px]:max-sm:hidden" />
          <span className="text-[11px] leading-3 max-[360px]:hidden sm:text-sm">{t("工具")}</span>
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        {hasLeft && <aside aria-label={t("页面")}
          className={`${drawer === "pages" ? "flex" : "hidden"} absolute inset-y-0 left-0 z-20 w-[260px] max-w-[85vw] flex-col border-r border-line bg-sidebar lg:static lg:z-auto lg:flex lg:w-[248px] lg:shrink-0`}>
          {pages && (
            <>
              <div className="shrink-0 px-4 pb-1.5 pt-4 text-xs text-muted">{t("页面")}</div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <PageList pages={pages.titles} current={pages.current} onSelect={(i) => { pages.onSelect(i); setDrawer(null); }} actions={pages.actions} />
              </div>
            </>
          )}
          {assets && <div className={pages ? "max-h-[40%] shrink-0 overflow-y-auto border-t border-line" : "min-h-0 flex-1 overflow-y-auto"}>{assets}</div>}
        </aside>}

        {/* The canvas iframe would swallow the pointer mid-drag, so it stops taking events while resizing. */}
        <main className={`relative flex min-w-0 flex-1 flex-col bg-surface ${dragging ? "pointer-events-none select-none" : ""}`}>{typeof canvas === "function" ? canvas(() => setDrawer("tools")) : canvas}</main>

        <aside aria-label={t("工具")} style={{ "--tools-w": `${toolsW}px` } as CSSProperties}
          className={`${drawer === "tools" ? "flex" : "hidden"} absolute inset-y-0 right-0 z-20 w-[320px] max-w-[85vw] flex-col border-l border-line bg-background lg:relative lg:z-auto lg:flex lg:w-(--tools-w) lg:max-w-none lg:shrink-0`}>
          <div role="separator" aria-orientation="vertical" aria-label={t("拖动调整宽度")} title={t("拖动调整宽度")}
            onPointerDown={startResize} onPointerMove={resize} onPointerUp={endResize} onPointerCancel={endResize}
            onDoubleClick={() => { setToolsW(TOOLS_W); localStorage.removeItem(TOOLS_W_KEY); }}
            className={`absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize touch-none lg:block after:absolute after:inset-y-0 after:left-[3px] after:w-0.5 after:transition-colors hover:after:bg-line-strong ${dragging ? "after:bg-line-strong" : ""}`} />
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
