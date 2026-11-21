"use client";
import { useT } from "@/components/i18n";

/** Numbered page titles; the selected one has the hover background. */
export function PageList({ pages, current, onSelect }: { pages: string[]; current: number | null; onSelect: (i: number) => void }) {
  const t = useT();
  return (
    <nav className="flex flex-col gap-0.5 px-3 pb-3" aria-label={t("页面")}>
      {pages.map((title, i) => (
        <button key={i} type="button" onClick={() => onSelect(i)} aria-current={current === i ? "true" : undefined} title={title}
          className={`flex h-9 w-full shrink-0 items-center gap-2.5 rounded-[10px] px-2.5 text-left text-sm hover:bg-hover ${current === i ? "bg-hover" : ""}`}>
          <span className="w-4 shrink-0 text-right text-xs tabular-nums text-muted">{i + 1}</span>
          <span className="min-w-0 truncate">{title}</span>
        </button>
      ))}
    </nav>
  );
}
