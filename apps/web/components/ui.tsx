import Link from "next/link";
import type { ReactNode } from "react";
import { getI18n } from "@/lib/i18n/server";

export function PageHeader({ title, eyebrow, actions, children }: { title: ReactNode; eyebrow?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-10 flex flex-wrap items-end justify-between gap-6 border-b border-line pb-8">
      <div className="min-w-0">
        {eyebrow && <div className="eyebrow mb-4">{eyebrow}</div>}
        <h1 className="h-serif text-[40px] leading-[0.98] lg:text-[60px]">{title}</h1>
        {children && <div className="mt-4 max-w-[720px] text-[15px] leading-[1.55] text-body lg:text-[17px]">{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label mb-1 block">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] text-ash">{hint}</span>}
    </label>
  );
}

/** Big serif number. `dark` for use inside a .card-dark panel. */
export function Stat({ value, label, sub, dark = false }: { value: ReactNode; label: ReactNode; sub?: ReactNode; dark?: boolean }) {
  return (
    <div className={`border-l py-1 pl-5 ${dark ? "border-paper/15" : "border-line"}`}>
      <div className={`h-serif text-[44px] leading-[0.9] lg:text-[56px] ${dark ? "!text-paper" : ""}`}>{value}</div>
      <div className={`mt-3 text-[14px] ${dark ? "text-paper/85" : "text-body"}`}>{label}</div>
      {sub && <div className={`mt-1 font-mono text-[11px] uppercase tracking-[0.08em] ${dark ? "text-ember" : "text-ash"}`}>{sub}</div>}
    </div>
  );
}

export async function StatusPill({ status }: { status: "draft" | "published" | "revoked" }) {
  const { t } = await getI18n();
  const map = { draft: ["草稿", ""], published: ["已发布", "!border-ink bg-ink !text-paper"], revoked: ["已撤回", "!border-rust !text-rust-deep"] } as const;
  const [label, c] = map[status];
  return <span className={`pill ${c}`}>{t(label)}</span>;
}

export function Empty({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-[20px] border border-dashed border-line bg-linen px-6 py-10">
      <div className="h-serif text-[26px] leading-tight">{title}</div>
      {children && <p className="max-w-[520px] text-[15px] leading-[1.55] text-body">{children}</p>}
      {action}
    </div>
  );
}

export function Tabs({ base, current, tabs }: { base: string; current: string; tabs: { key: string; label: string }[] }) {
  return (
    <nav className="no-scrollbar mb-8 flex gap-6 overflow-x-auto border-b border-line">
      {tabs.map((t) => (
        <Link key={t.key} href={`${base}?tab=${t.key}`} aria-current={current === t.key ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 pb-3 text-[15px] font-medium ${current === t.key ? "border-flame text-ink" : "border-transparent text-stone hover:text-ink"}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

