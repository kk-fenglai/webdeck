"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useLang, useT } from "@/components/i18n";
import { reportOptions, updateReportInfo } from "@/app/(admin)/slides/actions";
import { msg, sentence, type Message } from "@/lib/i18n/errors";

type Options = Awaited<ReturnType<typeof reportOptions>>;

/**
 * A page's name, and the department and period it is filed under. Filing it under a department makes it that
 * department's report, which can then be submitted; only someone who manages the page may change where it is filed.
 */
export function ReportInfo({ deck, canEdit, canManage, onSaved }: {
  deck: { id: string; space: string; title: string; departmentId: string | null; department: string; period: string; owner: string; customerName: string; customerCountry: string };
  canEdit: boolean;
  canManage: boolean;
  onSaved: () => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [title, setTitle] = useState(deck.title);
  const [deptId, setDeptId] = useState(deck.departmentId ?? "");
  const [period, setPeriod] = useState(deck.period);
  const [customerName, setCustomerName] = useState(deck.customerName);
  const [customerCountry, setCustomerCountry] = useState(deck.customerCountry);
  const [options, setOptions] = useState<Options | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message | null>(null);

  useEffect(() => {
    if (!canManage) return;
    let live = true;
    reportOptions(deck.space).then((o) => { if (live) setOptions(o); }).catch(() => { /* the department stays as it is */ });
    return () => { live = false; };
  }, [canManage, deck.space]);

  if (!canEdit) {
    const rows: [string, string][] = [["标题", deck.title], ["部门", deck.department], ["时间段", deck.period], ["负责人", deck.owner]];
    if (deck.customerName) rows.push(["客户公司", deck.customerName]);
    if (deck.customerCountry) rows.push(["客户国家 / 地区", deck.customerCountry]);
    return (
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 px-5 py-4 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{t(k)}</dt>
            <dd className="min-w-0 break-words">{v || "—"}</dd>
          </div>
        ))}
      </dl>
    );
  }

  const departments = options?.departments ?? [];
  const changed = title.trim() !== deck.title || deptId !== (deck.departmentId ?? "") || (deptId !== "" && period.trim() !== deck.period)
    || customerName.trim() !== deck.customerName || customerCountry.trim() !== deck.customerCountry;
  const ready = title.trim() !== "" && (deptId === "" || period.trim() !== "");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const r = await updateReportInfo(deck.id, { title, departmentId: deptId || null, period, customerName, customerCountry }).catch(() => ({ ok: false as const, error: msg("project.info") }));
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    router.refresh();
    onSaved();
  };

  return (
    <form onSubmit={save} className="space-y-5 p-5">
      <label className="block text-sm font-semibold">
        {t("标题")}
        <input required maxLength={120} value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} className="input mt-1 block" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-semibold">
          {t("部门（可不选）")}
          <select value={deptId} disabled={busy || !canManage || options === null} className="input mt-1 block"
            onChange={(e) => { setDeptId(e.target.value); setPeriod(departments.find((d) => d.id === e.target.value)?.period ?? ""); }}>
            <option value="">{t("不归入部门")}</option>
            {/* until the list loads, the current department is the only one known */}
            {options === null && deck.departmentId && <option value={deck.departmentId}>{deck.department}</option>}
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        {deptId !== "" && (
          <label className="block text-sm font-semibold">
            {t("时间段")}
            <input required value={period} disabled={busy || !canManage} onChange={(e) => setPeriod(e.target.value)} className="input mt-1 block" />
          </label>
        )}
      </div>
      {canManage && <p className="text-xs text-muted">{t("归入部门后，这份幻灯片就是该部门的汇报，可以提交，部门成员按部门的设置看到它。")}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-semibold">
          {t("客户公司（可不填）")}
          <input maxLength={120} value={customerName} disabled={busy} onChange={(e) => setCustomerName(e.target.value)} className="input mt-1 block" />
        </label>
        <label className="block text-sm font-semibold">
          {t("客户国家 / 地区（可不填）")}
          <input maxLength={120} value={customerCountry} disabled={busy} onChange={(e) => setCustomerCountry(e.target.value)} className="input mt-1 block" />
        </label>
      </div>
      <p className="text-sm text-muted">{t("负责人")} · {deck.owner || "—"}</p>
      {error && <p className="note-warn">{sentence(lang, error)}</p>}
      <div className="flex justify-end">
        <button type="submit" className="btn-primary" disabled={!ready || !changed || busy}>{t(busy ? "保存中…" : "保存")}</button>
      </div>
    </form>
  );
}
