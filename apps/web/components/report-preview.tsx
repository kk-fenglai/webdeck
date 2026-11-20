"use client";
import { useT } from "@/components/i18n";
import { DeckPreview } from "@/components/deck-preview";
import { watermarkBackground } from "@/lib/reports/sharing";

/** Right pane of the report studio: page counter and view switch, the live preview, and a strip of page thumbnails. */
export function ReportPreview({ html, slides, titles, mode, onMode, current, onSelect, generating, viewOnly, watermark }: {
  html: string;
  slides: number;
  titles: string[];
  mode: "read" | "present";
  onMode: (m: "read" | "present") => void;
  current: number | null;
  onSelect: (index: number) => void;
  generating: boolean;
  /** No selecting, copying, context menu or printing inside the preview (people who may not download). */
  viewOnly: boolean;
  /** Tiled "name · date" over the preview only (not over the chat). */
  watermark: { name: string; date: string } | null;
}) {
  const t = useT();
  const toggle = (m: "read" | "present", label: string) => (
    <button type="button" aria-pressed={mode === m} onClick={() => onMode(m)}
      className={`h-7 border border-black px-3 text-[13px] ${mode === m ? "bg-black text-white" : ""}`}>{t(label)}</button>
  );
  return (
    <section className="flex min-w-0 flex-1 flex-col" aria-label={t("预览")}>
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-black px-4 text-[13px]">
        <span className="font-mono">{slides ? `${current !== null ? current + 1 : "–"} / ${slides}` : "0"}{generating ? ` · ${t("生成中")}` : ""}</span>
        <div className="flex gap-1" role="group" aria-label={t("预览模式")}>{toggle("present", "放映@view")}{toggle("read", "手机")}</div>
      </div>
      <div className="relative flex min-h-0 flex-1 items-stretch justify-center overflow-hidden p-6">
        {slides ? (
          <DeckPreview html={html} mode={mode} variant="plain" current={current ?? undefined} onSlideClick={onSelect} viewOnly={viewOnly} />
        ) : (
          <p className="self-center text-[15px]">{t(generating ? "正在读材料…" : "还没有内容。在左边说一句话，或拖入文件。")}</p>
        )}
        {watermark && <div aria-hidden="true" data-watermark className="pointer-events-none absolute inset-0" style={{ backgroundImage: watermarkBackground(watermark.name, watermark.date) }} />}
      </div>
      {slides > 0 && (
        <nav className="flex shrink-0 gap-2 overflow-x-auto border-t border-black px-4 py-3" aria-label={t("页面")}>
          {titles.map((title, i) => (
            <button key={i} type="button" onClick={() => onSelect(i)} aria-current={current === i ? "true" : undefined} title={title}
              className={`flex aspect-video w-[104px] shrink-0 flex-col justify-between border border-black p-1.5 text-left text-[10px] leading-tight ${current === i ? "bg-black text-white" : "bg-white"}`}>
              <span className="font-mono">{i + 1}</span>
              <span className="line-clamp-2">{title}</span>
            </button>
          ))}
        </nav>
      )}
    </section>
  );
}
