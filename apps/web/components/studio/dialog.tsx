"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useT } from "@/components/i18n";

/** Centered modal on the native <dialog> (top layer, focus trap, Esc). Children mount only while open. */
export function Dialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    // closed by its owner, for another window to open, it does not say so again: that would close the other one
    <dialog ref={ref} onClose={() => { if (open) onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="m-auto max-h-[85vh] w-[min(640px,calc(100vw-32px))] max-w-none overflow-hidden rounded-2xl border border-line bg-background p-0 text-text backdrop:bg-[rgba(0,0,0,0.2)]">
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-line pl-5 pr-2">
            <h2 className="truncate text-base font-semibold">{title}</h2>
            <button type="button" onClick={onClose} aria-label={t("关闭")} className="flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-hover">
              <X size={18} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        </div>
      )}
    </dialog>
  );
}
