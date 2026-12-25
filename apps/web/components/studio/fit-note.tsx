"use client";
import { useId, useState } from "react";
import { ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import { useT } from "@/components/i18n";
import type { Unfit } from "@/components/deck-preview";

// A shadow at the lower edge while there is more to scroll to. The first layer moves with the lines and covers it at the end.
const MORE = "linear-gradient(transparent, var(--color-surface) 60%) bottom / 100% 28px no-repeat local, linear-gradient(transparent, rgb(0 0 0 / 0.16)) bottom / 100% 12px no-repeat scroll";

/** The slides that do not fit when they are presented. One is said at once, more are said when asked for; each leads to its slide. */
export function FitNote({ slides, onGo }: { slides: Unfit[]; onGo: (index: number) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const list = useId();
  const say = ({ slide: n, below, wide }: Unfit) => {
    const from = below && (below.what === "picture" ? t("图片@fit") : below.what === "chart" ? t("图表@fit") : t("「{text}」这一行", { text: below.text ?? "" }));
    if (from === null) return t("第 {n} 页太宽：放映时「{text}」的左右两边会被切掉。请改短，或分成几行。", { n, text: wide ?? "" });
    if (wide === null) return t("第 {n} 页放不下：放映时从{from}起要往下滚才看得到。", { n, from });
    return t("第 {n} 页太宽，也太长：放映时「{wide}」的左右两边会被切掉，从{from}起要往下滚才看得到。请把太宽的内容改短，或分成几行。", { n, wide, from });
  };
  // 40px to hit, for a finger too; the arrow stands beside all lines of a sentence and is never squeezed
  const row = "flex min-h-10 w-full items-center gap-2 py-1.5 text-left hover:underline", words = "min-w-0 flex-1 break-words";
  const line = (u: Unfit) => (
    <button type="button" className={row} onClick={() => onGo(u.slide - 1)}>
      <span className={words}>{say(u)}</span><ChevronRight size={16} className="shrink-0" aria-hidden />
    </button>
  );
  const Turn = open ? ChevronUp : ChevronDown;
  return (
    <div role="status" className="note-warn">
      {slides.length === 1 ? line(slides[0]) : <>
        <button type="button" aria-expanded={open} aria-controls={list} className={row} onClick={() => setOpen(!open)}>
          <span className={words}>{t("有 {n} 页放不下。点一下看是哪几页。", { n: slides.length })}</span><Turn size={16} className="shrink-0" aria-hidden />
        </button>
        <ul id={list} hidden={!open} className="max-h-[36dvh] overflow-y-auto font-normal lg:max-h-45" style={{ background: MORE }}>{slides.map((u) => <li key={u.slide}>{line(u)}</li>)}</ul>
      </>}
    </div>
  );
}
