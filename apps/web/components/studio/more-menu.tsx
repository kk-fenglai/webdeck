"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { useT } from "@/components/i18n";

type Item = { key: string; label: string; onSelect?: () => void; href?: string; danger?: boolean };

/** "More" secondary button with a dropdown; closes on an outside click, Esc, or choosing an item. Labels arrive translated. */
export function MoreMenu({ items }: { items: Item[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open]);

  const cls = "flex h-9 w-full shrink-0 items-center rounded-[10px] px-2.5 text-left text-sm hover:bg-hover";
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} aria-label={t("更多")}
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-background px-3 text-sm font-semibold hover:bg-surface">
        <MoreHorizontal size={18} />
        <span className="hidden sm:inline">{t("更多")}</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-[calc(100%+6px)] z-30 flex w-[200px] flex-col gap-0.5 rounded-2xl border border-line bg-background p-1.5">
          {items.map((it, i) => (
            <Fragment key={it.key}>
              {/* no red in the palette: a rule sets destructive items apart */}
              {it.danger && i > 0 && <div role="separator" className="my-1 h-px shrink-0 bg-line" />}
              {it.href ? (
                <a role="menuitem" href={it.href} onClick={() => { it.onSelect?.(); setOpen(false); }} className={cls}>{it.label}</a>
              ) : (
                <button role="menuitem" type="button" onClick={() => { setOpen(false); it.onSelect?.(); }} className={cls}>{it.label}</button>
              )}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
