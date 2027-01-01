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
      <div className={`relative flex min-h-0 flex-1 items-stretch justify-center overflow-hidden pt-4 ${mode === "present" ? `px-8 pb-8 max-lg:px-4 max-lg:pb-[calc(1rem+env(safe-area-inset-bottom))] ${PHONE_CANVAS}` : "px-4 pb-4"}`}>
        {empty ?? (
          <div className={`h-full w-full ${mode === "present" ? PHONE_STAGE : ""}`}>
            <div className={`preview-box relative h-full w-full ${mode === "present" ? PHONE_SLIDE : ""}`}>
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

// On a phone the slide and its buttons are one group in the middle of the canvas, in one of three ways (globals.css):
// "stacked": the up arrow, the slide, the down arrow and the number, one below the other. The buttons take 144px of height.
// "beside": the slide, and to its right the arrows with the number between. For a phone on its side, and for an upright one
// where a note leaves so little height that a stacked slide would be the smaller. The group then has 8px free on either side.
// "low", a case of "beside": no height for one arrow above the other, so they stand side by side and the number is only read out.
const PHONE_CANVAS = "max-lg:@container-size/canvas";
const PHONE_STAGE = "max-lg:grid max-lg:content-center max-lg:items-center max-lg:justify-center max-lg:justify-items-center beside:max-lg:grid-cols-[auto_44px] beside:max-lg:grid-rows-[1fr_auto_1fr] beside:max-lg:gap-x-4 beside:max-lg:gap-y-1 beside:max-lg:portrait:-mx-2 beside:max-lg:portrait:w-[calc(100%+1rem)] beside:max-lg:portrait:gap-x-2 low:max-lg:grid-cols-[auto_44px_44px]";
const PHONE_SLIDE = "max-lg:h-[calc(var(--slide)*9/16)] max-lg:w-(--slide) stacked:max-lg:row-start-2 stacked:max-lg:[--slide:min(100cqw,calc((100cqh-144px)*16/9))] beside:max-lg:row-span-3 beside:max-lg:[--slide:min(calc(100cqw-60px),calc(100cqh*16/9))] beside:max-lg:portrait:[--slide:min(calc(100cqw-36px),calc(100cqh*16/9))]";

/** Turns the slides with a thumb, on a phone only. Its parts take their places in PHONE_STAGE, never over the slide. */
function Pager({ current, total, onSelect }: { current: number; total: number; onSelect: (index: number) => void }) {
  const t = useT();
  const arrow = (by: 1 | -1, name: string, Icon: typeof ArrowUp, place: string) => {
    const none = current + by < 0 || current + by >= total;
    // grey, but not `disabled`: that would take the keyboard's focus away. Two quick taps must not zoom the page.
    return (
      <button type="button" className={`btn-ghost size-11 touch-manipulation px-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-45 low:row-span-3 low:row-start-1 low:self-center ${place}`}
        aria-label={name} aria-disabled={none} onClick={() => { if (!none) onSelect(current + by); }}><Icon size={20} /></button>
    );
  };
  return (
    <div role="group" aria-label={t("翻页")} className="contents lg:hidden">
      {arrow(-1, t("上一页"), ArrowUp, "stacked:row-start-1 stacked:mb-4 beside:col-start-2 beside:row-start-1 beside:self-end")}
      <span aria-live="polite" className="whitespace-nowrap text-xs text-muted stacked:row-start-4 stacked:mt-1.5 beside:col-start-2 beside:row-start-2 low:sr-only">{current + 1} / {total}</span>
      {arrow(1, t("下一页"), ArrowDown, "stacked:row-start-3 stacked:mt-4 beside:col-start-2 beside:row-start-3 beside:self-start low:col-start-3")}
    </div>
  );
}
