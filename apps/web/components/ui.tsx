import Link from "next/link";
import type { ReactNode } from "react";
import { getI18n } from "@/lib/i18n/server";

export function PageHeader({ title, eyebrow, actions, children }: { title: ReactNode; eyebrow?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-6">
      <div className="min-w-0">
        {eyebrow && <div className="mb-2 text-[12px] font-medium text-muted">{eyebrow}</div>}
        <h1 className="text-[24px] font-normal leading-tight text-text">{title}</h1>
        {children && <div className="mt-2 max-w-[720px] text-[14px] leading-[1.55] text-muted">{children}</div>}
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
      {hint && <span className="mt-1 block text-[12px] text-muted">{hint}</span>}
    </label>
  );
}

export function Stat({ value, label, sub }: { value: ReactNode; label: ReactNode; sub?: ReactNode }) {
  return (
    <div className="border-l border-line py-1 pl-5">
      <div className="text-[24px] font-semibold leading-none text-text">{value}</div>
      <div className="mt-3 text-[14px] text-text">{label}</div>
      {sub && <div className="mt-1 text-[12px] text-muted">{sub}</div>}
    </div>
  );
}

export async function StatusPill({ status }: { status: "draft" | "published" | "revoked" }) {
  const { t } = await getI18n();
  const map = { draft: ["草稿", ""], published: ["已发布", "bg-surface text-text"], revoked: ["已撤回", "text-text"] } as const;
  const [label, c] = map[status];
  return <span className={`pill ${c}`}>{t(label)}</span>;
}

export function Empty({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-2xl bg-surface px-6 py-10">
      <div className="text-[16px] font-semibold leading-tight">{title}</div>
      {children && <p className="max-w-[520px] text-[14px] leading-[1.55] text-muted">{children}</p>}
      {action}
    </div>
  );
}

export function Tabs({ base, current, tabs }: { base: string; current: string; tabs: { key: string; label: string }[] }) {
  return (
    <nav className="lang no-scrollbar mb-8 w-fit max-w-full overflow-x-auto">
      {tabs.map((t) => (
        <Link key={t.key} href={`${base}?tab=${t.key}`} aria-current={current === t.key ? "page" : undefined}
          className={`inline-flex h-9 items-center whitespace-nowrap rounded-full px-3 text-[14px] font-semibold tracking-[-0.08px] hover:text-text ${current === t.key ? "bg-surface text-text" : "text-muted"}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
