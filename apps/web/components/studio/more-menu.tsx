"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import { Check, MoreHorizontal } from "lucide-react";
import { useT } from "@/components/i18n";

/** `checked`: a setting for the items above it, so choosing it leaves the menu open. `narrow`: only listed below the sm breakpoint, where the top bar folds those buttons into this menu. */
type Item = { key: string; label: string; onSelect?: () => void; href?: string; danger?: boolean; narrow?: boolean; disabled?: boolean; checked?: boolean };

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
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-background px-2 sm:px-3 text-sm font-semibold hover:bg-surface">
        <MoreHorizontal size={18} />
        <span className="hidden sm:inline">{t("更多")}</span>
      </button>
      {open && (
        // below sm the button can sit anywhere in the bar, so pin the menu to the viewport's right edge instead
        <div role="menu" className="fixed right-2 top-[58px] z-30 max-h-[calc(100dvh-70px)] overflow-y-auto sm:absolute sm:right-0 sm:top-[calc(100%+6px)] flex w-[200px] flex-col gap-0.5 rounded-2xl border border-line bg-background p-1.5">
          {items.map((it, i) => (
            <Fragment key={it.key}>
              {/* no red in the palette: a rule sets destructive items apart */}
              {it.danger && i > 0 && <div role="separator" className="my-1 h-px shrink-0 bg-line" />}
              {it.checked !== undefined ? (
                <button role="menuitemcheckbox" type="button" aria-checked={it.checked} onClick={it.onSelect} className={`${cls} gap-2`}>
                  <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded border ${it.checked ? "border-text bg-text text-white" : "border-line-strong"}`}>{it.checked && <Check size={12} strokeWidth={3} />}</span>
                  {it.label}
                </button>
              ) : it.href ? (
                <a role="menuitem" href={it.href} onClick={() => { it.onSelect?.(); setOpen(false); }} className={`${cls} ${it.narrow ? "sm:hidden" : ""}`}>{it.label}</a>
              ) : (
                <button role="menuitem" type="button" disabled={it.disabled} onClick={() => { setOpen(false); it.onSelect?.(); }}
                  className={`${cls} disabled:text-placeholder disabled:hover:bg-transparent ${it.narrow ? "sm:hidden" : ""}`}>{it.label}</button>
              )}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
