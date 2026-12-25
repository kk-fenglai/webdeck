"use client";
import type { ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useT } from "@/components/i18n";
import { DeckPreview, type PreviewEdit, type Unfit } from "@/components/deck-preview";
import { watermarkBackground } from "@/lib/slides/sharing";

export type PreviewMode = "present" | "web";

/** Studio canvas: the whole deck as the web page a reader gets ("web") or the current page as a 16:9 slide ("present"). */
export function Canvas({ html, mode, onMode, current, total, onSelect, viewOnly = false, watermark = null, empty, edit, tools, notes, onFit, visit }: {
  html: string;
  mode: PreviewMode;
  onMode: (m: PreviewMode) => void;
  current: number | null;
  /** How many slides there are. */
  total: number;
  onSelect: (index: number) => void;
  /** Hears which slides do not fit when presented; a new `visit` shows `current` again. */
  onFit?: (slides: Unfit[]) => void;
  visit?: number;
  /** No selecting, copying, context menu or printing inside the canvas. */
  viewOnly?: boolean;
  /** Tiled "name · date" over the canvas only. */
  watermark?: { name: string; date: string } | null;
  /** Shown instead of the page while there is nothing to render yet. */
  empty?: ReactNode;
  /** Lets the text be edited where it stands; `html` must then be an editable build. */
  edit?: Omit<PreviewEdit, "labels">;
  /** Stands across from the choice of view. */
  tools?: ReactNode;
  /** What there is to say about the slides. It comes and goes, so it stands below the buttons: they must not move under the pointer. */
  notes?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div className="flex shrink-0 items-center justify-between pl-4 pr-3 pt-3">
        <div>{tools}</div>
        <div className="lang" role="group" aria-label={t("预览模式")}>
          <button type="button" aria-pressed={mode === "present"} onClick={() => onMode("present")}>{t("放映@view")}</button>
          <button type="button" aria-pressed={mode === "web"} onClick={() => onMode("web")}>{t("网页@view")}</button>
        </div>
      </div>
      {notes}
      <div className={`${empty ? "" : "preview-box "}relative flex min-h-0 flex-1 items-stretch justify-center overflow-hidden pt-4 ${mode === "present" ? "px-8 pb-8 max-lg:px-4 max-lg:pb-[calc(1rem+env(safe-area-inset-bottom))]" : "px-4 pb-4"}`}>
        {empty ?? (
          <div className={`h-full w-full ${mode === "present" ? PHONE_STAGE : ""}`}>
            <div className={`h-full w-full ${mode === "present" ? PHONE_SLIDE : ""}`}>
              <DeckPreview html={html} mode={mode} single current={current ?? undefined} onSlideClick={onSelect} viewOnly={viewOnly} onFit={onFit} visit={visit}
                edit={edit && { ...edit, labels: { bold: t("加粗"), link: t("链接"), apply: t("确定") } }} />
            </div>
            {mode === "present" && <Pager current={current ?? 0} total={total} onSelect={onSelect} />}
          </div>
        )}
        {watermark && <div aria-hidden="true" data-watermark className="pointer-events-none absolute inset-0" style={{ backgroundImage: watermarkBackground(watermark.name, watermark.date) }} />}
      </div>
    </div>
  );
}

// On a phone the slide and its buttons are one group in the middle of the canvas. Upright: the up arrow, the slide, the
// down arrow and the number, one below the other. On its side: the slide, and beside it the arrows with the number between.
// The slide is the largest that leaves the buttons their room: 144px of height upright, 60px of width on its side.
const PHONE_STAGE = "max-lg:grid max-lg:content-center max-lg:items-center max-lg:justify-center max-lg:justify-items-center max-lg:[container-type:size] landscape:max-lg:grid-cols-[auto_44px] landscape:max-lg:grid-rows-[1fr_auto_1fr] landscape:max-lg:gap-x-4 landscape:max-lg:gap-y-1";
const PHONE_SLIDE = "max-lg:h-[calc(var(--slide)*9/16)] max-lg:w-(--slide) portrait:max-lg:row-start-2 portrait:max-lg:[--slide:min(100cqw,calc((100cqh-144px)*16/9))] landscape:max-lg:row-span-3 landscape:max-lg:[--slide:min(calc(100cqw-60px),calc(100cqh*16/9))]";

/** Turns the slides with a thumb, on a phone only. Its parts take their places in PHONE_STAGE, never over the slide. */
function Pager({ current, total, onSelect }: { current: number; total: number; onSelect: (index: number) => void }) {
  const t = useT();
  // two quick taps must not zoom the page
  const arrow = "btn-ghost size-11 touch-manipulation px-0";
  return (
    <div role="group" aria-label={t("翻页")} className="contents lg:hidden">
      <button type="button" className={`${arrow} portrait:row-start-1 portrait:mb-4 landscape:col-start-2 landscape:row-start-1 landscape:self-end`}
        aria-label={t("上一页")} disabled={current <= 0} onClick={() => onSelect(current - 1)}><ArrowUp size={20} /></button>
      <span aria-live="polite" className="whitespace-nowrap text-xs text-muted portrait:row-start-4 portrait:mt-1.5 landscape:col-start-2 landscape:row-start-2">{current + 1} / {total}</span>
      <button type="button" className={`${arrow} portrait:row-start-3 portrait:mt-4 landscape:col-start-2 landscape:row-start-3 landscape:self-start`}
        aria-label={t("下一页")} disabled={current >= total - 1} onClick={() => onSelect(current + 1)}><ArrowDown size={20} /></button>
    </div>
  );
}
