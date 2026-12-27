"use client";
import type { ReactNode } from "react";
import { useT } from "@/components/i18n";
import { DeckPreview, type PreviewEdit, type Unfit } from "@/components/deck-preview";
import { watermarkBackground } from "@/lib/slides/sharing";

export type PreviewMode = "present" | "web";

/** Studio canvas: the whole deck as the web page a reader gets ("web") or the current page as a 16:9 slide ("present"). */
export function Canvas({ html, mode, onMode, current, onSelect, viewOnly = false, watermark = null, empty, edit, tools, notes, onFit, visit }: {
  html: string;
  mode: PreviewMode;
  onMode: (m: PreviewMode) => void;
  current: number | null;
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
      <div className={`${empty ? "" : "preview-box "}relative flex min-h-0 flex-1 items-stretch justify-center overflow-hidden pt-4 ${mode === "present" ? "px-8 pb-8" : "px-4 pb-4"}`}>
        {empty ?? (
          <DeckPreview html={html} mode={mode} single current={current ?? undefined} onSlideClick={onSelect} viewOnly={viewOnly} onFit={onFit} visit={visit}
            edit={edit && { ...edit, labels: { bold: t("加粗"), link: t("链接"), apply: t("确定") } }} />
        )}
        {watermark && <div aria-hidden="true" data-watermark className="pointer-events-none absolute inset-0" style={{ backgroundImage: watermarkBackground(watermark.name, watermark.date) }} />}
      </div>
    </div>
  );
}
