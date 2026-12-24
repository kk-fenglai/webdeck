"use client";
import { useState, type ReactNode } from "react";
import { Dialog } from "@/components/studio/dialog";

/** A settings group: a heading over a ruled list of rows. */
export function SettingsSection({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-10">
      <div className="border-b border-line pb-3">
        <h2 className="text-[15px] font-semibold text-text">{title}</h2>
        {description && <p className="mt-1 text-[13px] leading-[1.5] text-muted">{description}</p>}
      </div>
      <div className="divide-y divide-line">{children}</div>
    </section>
  );
}

/** One setting: its name (and a line under it) on the left, its value and control on the right, or below when both do not fit. */
export function SettingsRow({ label, sub, children }: { label: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-[60px] flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 wrap-anywhere">
      <div className={sub ? "min-w-40 flex-1" : "flex-auto"}>
        <div className="text-sm text-text">{label}</div>
        {sub && <div className="mt-0.5 text-[13px] leading-[1.5] text-muted">{sub}</div>}
      </div>
      {children && <div className="ml-auto flex min-w-0 items-center gap-3 text-sm text-muted">{children}</div>}
    </div>
  );
}

export const smallBtn = "btn-ghost h-8 px-3.5 text-[13px]";

/** A small button that opens a dialog holding the row's form; `defaultOpen` brings it back after a failed submit. */
export function DialogButton({ label, title, defaultOpen = false, children }: { label: ReactNode; title: ReactNode; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <>
      <button type="button" className={smallBtn} onClick={() => setOpen(true)}>{label}</button>
      <Dialog open={open} onClose={() => setOpen(false)} title={title}>
        <div className="p-5">{children}</div>
      </Dialog>
    </>
  );
}

/** Submits the enclosing form as soon as a control inside it changes (a select or a switch). */
export function SubmitOnChange({ children }: { children: ReactNode }) {
  return <span className="contents" onChange={(e) => (e.target as HTMLInputElement).form?.requestSubmit()}>{children}</span>;
}

/** An on/off switch over a checkbox named `name`. */
export function Switch({ name, defaultChecked, label }: { name: string; defaultChecked: boolean; label: string }) {
  return (
    <label className="relative inline-flex cursor-pointer items-center">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} aria-label={label} className="peer sr-only" />
      <span className="h-6 w-10 rounded-full bg-line-strong transition-colors after:absolute after:left-[3px] after:top-[3px] after:size-[18px] after:rounded-full after:bg-white after:shadow-sm after:transition-transform peer-checked:bg-text peer-checked:after:translate-x-4 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-text" />
    </label>
  );
}
