"use client";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { useT } from "@/components/i18n";

export type PageListActions = {
  disabled?: boolean;
  onMove: (from: number, to: number) => void;
  onDelete: (index: number) => void;
  onAdd: () => void;
};

/** Numbered page titles with optional per-slide reorder/delete and add-slide actions. */
export function PageList({ pages, current, onSelect, actions }: {
  pages: string[];
  current: number | null;
  onSelect: (i: number) => void;
  actions?: PageListActions;
}) {
  const t = useT();
  const actionBtn = "flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-background hover:text-text disabled:opacity-30";
  return (
    <nav className="flex flex-col gap-0.5 px-2 pb-3" aria-label={t("页面")}>
      {pages.map((title, i) => (
        <div key={i} className={`flex min-h-9 w-full shrink-0 items-center gap-0.5 rounded-[10px] pl-2 pr-1 hover:bg-hover ${current === i ? "bg-hover" : ""}`}>
          <button type="button" onClick={() => onSelect(i)} aria-current={current === i ? "true" : undefined} title={title}
            className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-sm">
            <span className="w-4 shrink-0 text-right text-xs tabular-nums text-muted">{i + 1}</span>
            <span className="min-w-0 truncate">{title}</span>
          </button>
          {actions && (
            <div className="flex shrink-0 items-center">
              <button type="button" disabled={actions.disabled || i === 0} onClick={() => actions.onMove(i, i - 1)}
                aria-label={t("上移第 {n} 页", { n: i + 1 })} title={t("上移第 {n} 页", { n: i + 1 })} className={actionBtn}>
                <ChevronUp size={14} aria-hidden="true" />
              </button>
              <button type="button" disabled={actions.disabled || i === pages.length - 1} onClick={() => actions.onMove(i, i + 1)}
                aria-label={t("下移第 {n} 页", { n: i + 1 })} title={t("下移第 {n} 页", { n: i + 1 })} className={actionBtn}>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              <button type="button" disabled={actions.disabled || pages.length < 2} onClick={() => actions.onDelete(i)}
                aria-label={t("删除第 {n} 页", { n: i + 1 })} title={pages.length < 2 ? t("至少保留一页") : t("删除第 {n} 页", { n: i + 1 })} className={actionBtn}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      ))}
      {actions && (
        <button type="button" disabled={actions.disabled} onClick={actions.onAdd}
          className="mt-1 flex h-9 w-full shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-line px-2.5 text-xs font-medium text-muted hover:bg-hover hover:text-text disabled:opacity-45">
          <Plus size={14} aria-hidden="true" />
          <span>{t("加一页")}</span>
        </button>
      )}
    </nav>
  );
}
