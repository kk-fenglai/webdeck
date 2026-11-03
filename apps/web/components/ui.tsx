import Link from "next/link";
import type { ReactNode } from "react";

export function PageHeader({ title, eyebrow, actions, children }: { title: ReactNode; eyebrow?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <div className="label mb-2">{eyebrow}</div>}
        <h1 className="h-serif text-[34px] leading-[1.1] md:text-[40px]">{title}</h1>
        {children && <div className="mt-2 text-[14px] text-black/60">{children}</div>}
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
      {hint && <span className="mt-1 block text-[12px] text-black/45">{hint}</span>}
    </label>
  );
}

export function Stat({ value, label, sub }: { value: ReactNode; label: ReactNode; sub?: ReactNode }) {
  return (
    <div className="border-l border-black/10 py-1 pl-4">
      <div className="h-serif text-[40px] leading-none">{value}</div>
      <div className="mt-2 text-[14px] text-black/65">{label}</div>
      {sub && <div className="mt-0.5 text-[12px] text-black/40">{sub}</div>}
    </div>
  );
}

export function StatusPill({ status }: { status: "draft" | "published" | "revoked" }) {
  const map = { draft: ["草稿", "bg-black/[.06] text-black/60"], published: ["已发布", "bg-emerald-50 text-emerald-700"], revoked: ["已撤回", "bg-red-50 text-red-700"] } as const;
  const [t, c] = map[status];
  return <span className={`pill ${c}`}>{t}</span>;
}

export function Empty({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-start gap-3 border-dashed py-10">
      <div className="h-serif text-[24px]">{title}</div>
      {children && <p className="max-w-[520px] text-[14px] text-black/60">{children}</p>}
      {action}
    </div>
  );
}

export function Tabs({ base, current, tabs }: { base: string; current: string; tabs: { key: string; label: string }[] }) {
  return (
    <nav className="mb-6 flex gap-1 border-b border-black/10">
      {tabs.map((t) => (
        <Link key={t.key} href={`${base}?tab=${t.key}`} className={`-mb-px border-b-2 px-3 py-2 font-mono text-[12px] uppercase tracking-[-0.01em] ${current === t.key ? "border-black text-black" : "border-transparent text-black/45 hover:text-black/70"}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function fmtDate(d: Date | string | null | undefined, withTime = true) {
  if (!d) return "—";
  const x = typeof d === "string" ? new Date(d) : d;
  return x.toLocaleString("zh-CN", { month: "numeric", day: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), hour12: false });
}
export function fmtDuration(ms: number) {
  if (!ms || ms < 1000) return "<1 秒";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  return `${m} 分 ${s % 60} 秒`;
}
