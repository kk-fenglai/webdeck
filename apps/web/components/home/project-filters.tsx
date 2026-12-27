"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";

type Query = { view?: string; type?: string; department?: string; period?: string };

const PILL = "inline-flex h-9 items-center rounded-full border border-line-strong px-4 text-[14px] font-medium";

export function ProjectFilters({ query, departments, periods }: {
  query: Query;
  departments: { id: string; name: string }[];
  periods: string[];
}) {
  const t = useT();
  const router = useRouter();
  const href = (patch: Partial<Query>) => {
    const next = { ...query, ...patch };
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
    const s = q.toString();
    return s ? `/home?${s}` : "/home";
  };
  const go = (patch: Partial<Query>) => router.push(href(patch));
  const types: [string | undefined, string][] = [[undefined, t("全部")], ["slides", t("幻灯片")], ["page", t("自由页面")]];
  const select = "h-9 max-w-[200px] truncate rounded-full border border-line-strong bg-background px-3 text-[14px] font-medium hover:bg-surface";
  return (
    <div className="mt-8 flex flex-wrap items-center gap-2">
      {types.map(([value, label]) => (
        <Link key={label} href={href({ type: value })} aria-current={query.type === value || (!query.type && !value) ? "true" : undefined}
          className={`${PILL} ${(query.type ?? undefined) === value ? "bg-surface" : "hover:bg-surface"}`}>{label}</Link>
      ))}
      {departments.length > 0 && (
        <select aria-label={t("部门")} title={departments.find((d) => d.id === query.department)?.name} value={query.department ?? ""} onChange={(e) => go({ department: e.target.value || undefined })} className={select}>
          <option value="">{t("全部部门")}</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      )}
      {periods.length > 0 && (
        <select aria-label={t("时间段")} title={query.period} value={query.period ?? ""} onChange={(e) => go({ period: e.target.value || undefined })} className={select}>
          <option value="">{t("全部时间段")}</option>
          {periods.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      )}
    </div>
  );
}
