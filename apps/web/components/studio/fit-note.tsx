"use client";
import { useId, useState } from "react";
import { useT } from "@/components/i18n";
import type { Unfit } from "@/components/deck-preview";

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
  const line = (u: Unfit) => <button type="button" className="block w-full break-words py-1 text-left hover:underline" onClick={() => onGo(u.slide - 1)}>{say(u)}</button>;
  return (
    <div role="status" className="note-warn">
      {slides.length === 1 ? line(slides[0]) : <>
        <button type="button" aria-expanded={open} aria-controls={list} className="block w-full py-1 text-left hover:underline" onClick={() => setOpen(!open)}>
          {t("有 {n} 页放不下。点一下看是哪几页。", { n: slides.length })}
        </button>
        <ul id={list} hidden={!open} className="max-h-40 overflow-y-auto font-normal">{slides.map((u) => <li key={u.slide}>{line(u)}</li>)}</ul>
      </>}
    </div>
  );
}
