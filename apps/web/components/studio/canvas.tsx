"use client";
import type { ReactNode } from "react";
import { useT } from "@/components/i18n";
import { DeckPreview } from "@/components/deck-preview";
import { watermarkBackground } from "@/lib/reports/sharing";

/** Studio canvas: the current page as a 16:9 slide ("present") or the whole deck as the phone article ("read"). */
export function Canvas({ html, mode, onMode, current, onSelect, viewOnly = false, watermark = null, empty }: {
  html: string;
  mode: "present" | "read";
  onMode: (m: "present" | "read") => void;
  current: number | null;
  onSelect: (index: number) => void;
  /** No selecting, copying, context menu or printing inside the canvas. */
  viewOnly?: boolean;
  /** Tiled "name · date" over the canvas only. */
  watermark?: { name: string; date: string } | null;
  /** Shown instead of the page while there is nothing to render yet. */
  empty?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="relative flex h-full min-h-0 w-full flex-col">
      <div className="absolute right-3 top-3 z-10">
        <div className="lang" role="group" aria-label={t("预览模式")}>
          <button type="button" aria-pressed={mode === "present"} onClick={() => onMode("present")}>{t("放映@view")}</button>
          <button type="button" aria-pressed={mode === "read"} onClick={() => onMode("read")}>{t("文章@view")}</button>
        </div>
      </div>
      <div className={`relative flex min-h-0 flex-1 items-stretch justify-center overflow-hidden ${mode === "present" ? "px-8 pb-8 pt-[72px]" : "px-4 pb-4 pt-[72px]"}`}>
        {empty ?? (
          <DeckPreview html={html} mode={mode} variant="plain" single current={current ?? undefined} onSlideClick={onSelect} viewOnly={viewOnly} />
        )}
        {watermark && <div aria-hidden="true" data-watermark className="pointer-events-none absolute inset-0" style={{ backgroundImage: watermarkBackground(watermark.name, watermark.date) }} />}
      </div>
    </div>
  );
}
