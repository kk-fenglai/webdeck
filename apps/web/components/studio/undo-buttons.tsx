"use client";
import { Redo2, Undo2 } from "lucide-react";
import { useT } from "@/components/i18n";
import type { T } from "@/lib/i18n/core";
import type { By, Way } from "@/lib/slides/undo-record";

const WHY: Record<Way, Record<By | "nothing", (t: T) => string>> = {
  undo: {
    nothing: (t) => t("没有可以撤销的修改。"),
    ai: (t) => t("AI 后来改过同一页，你之前的修改不能再撤销。要找回之前的内容，请打开「更多 → 版本」。"),
    other: (t) => t("同一页后来在别处改过，你之前的修改不能再撤销。"),
    restore: (t) => t("回退到旧版本时换掉了同一页，你之前的修改不能再撤销。要找回之前的内容，请打开「更多 → 版本」。"),
  },
  redo: {
    nothing: (t) => t("没有可以重做的修改。"),
    ai: (t) => t("AI 后来改过同一页，你之前的修改不能再重做。要找回之前的内容，请打开「更多 → 版本」。"),
    other: (t) => t("同一页后来在别处改过，你之前的修改不能再重做。"),
    restore: (t) => t("回退到旧版本时换掉了同一页，你之前的修改不能再重做。要找回之前的内容，请打开「更多 → 版本」。"),
  },
};
/** Why there is no step that way, in words; null when there is one. */
export const whyNone = (t: T, way: Way, none: By | "nothing" | null) => none && WHY[way][none](t);

/** Undo and redo. One with nothing to do is grey, and still says why when it is pressed. */
export function UndoButtons({ why, onMove }: { why: (way: Way) => string | null; onMove: (way: Way) => void }) {
  const t = useT();
  return (
    <div className="lang w-max" role="group" aria-label={`${t("撤销@edit")} / ${t("重做")}`}>
      {([["undo", t("撤销@edit"), Undo2], ["redo", t("重做"), Redo2]] as const).map(([way, name, Icon]) => {
        const none = why(way);
        // the text box keeps the keys, and the phone its keyboard
        return (
          <button key={way} type="button" aria-label={name} title={none ?? name} aria-disabled={none !== null} className="aria-disabled:opacity-45"
            onMouseDown={(e) => e.preventDefault()} onClick={() => onMove(way)}>
            <Icon size={18} />
          </button>
        );
      })}
    </div>
  );
}

/** The studio's live region reads it out; this is what is seen. */
export function WhyNot({ why, onClose }: { why: string; onClose: () => void }) {
  const t = useT();
  return (
    <div className="note flex flex-wrap items-center gap-x-3 gap-y-2 bg-background">
      <span>{why}</span>
      <button type="button" className="btn-ghost h-8 px-3" onClick={onClose}>{t("关闭")}</button>
    </div>
  );
}
