"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useLang, useT } from "@/components/i18n";
import { translateMsg } from "@/lib/i18n/core";
import { Dialog } from "@/components/studio/dialog";
import { reportOptions, startReport } from "@/app/(admin)/reports/actions";
import { startProposal } from "@/app/(admin)/decks/actions";

const NEW_PROJECT_EVENT = "shell:new-project";

type Kind = "report" | "proposal";
type Options = Awaited<ReturnType<typeof reportOptions>>;

/** Opens the new-project dialog, which the app sidebar hosts on every admin page. */
export function NewProjectButton({ className, children, onOpen }: { className?: string; children: ReactNode; onOpen?: () => void }) {
  return (
    <button type="button" className={className} onClick={() => { onOpen?.(); window.dispatchEvent(new Event(NEW_PROJECT_EVENT)); }}>
      {children}
    </button>
  );
}

export function NewProjectDialog() {
  const t = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(NEW_PROJECT_EVENT, show);
    return () => window.removeEventListener(NEW_PROJECT_EVENT, show);
  }, []);
  return (
    <Dialog open={open} onClose={() => setOpen(false)} title={t("新建工程")}>
      <NewProjectForm onClose={() => setOpen(false)} />
    </Dialog>
  );
}

/** Name, kind and, for a report, department and period; creates the project and opens its studio. */
function NewProjectForm({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<Kind>("report");
  const [options, setOptions] = useState<Options | null>(null);
  const [deptId, setDeptId] = useState("");
  const [period, setPeriod] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    reportOptions().then((o) => {
      if (!live) return;
      setOptions(o);
      const first = o.departments.find((d) => d.id === o.defaultDepartment);
      if (first) { setDeptId(first.id); setPeriod(first.period); } else setKind("proposal");
    }).catch(() => { if (live) { setOptions({ departments: [], defaultDepartment: null }); setKind("proposal"); } });
    return () => { live = false; };
  }, []);

  const noDepartments = options !== null && options.departments.length === 0;
  const report = kind === "report";
  const ready = title.trim() !== "" && (!report || (deptId !== "" && period.trim() !== ""));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    let r: { id: string } | { error: string };
    try {
      r = report ? await startReport({ departmentId: deptId, period, title }) : await startProposal({ title });
    } catch {
      r = { error: "创建失败，请重试" };
    }
    if ("error" in r) { setError(r.error); setBusy(false); return; }
    router.push(report ? `/reports/${r.id}` : `/decks/${r.id}`);
  };

  return (
    <form onSubmit={submit} className="space-y-5 p-5">
      <label className="block text-sm font-semibold">
        {t("工程名称")}
        {/* showModal() runs after this mounts and focuses the element carrying the autofocus attribute, which React's autoFocus prop does not render */}
        <input ref={(el) => el?.setAttribute("autofocus", "")} required maxLength={120} value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} className="input mt-1 block" />
      </label>
      <div>
        <div className="text-sm font-semibold">{t("类型")}</div>
        <div className="lang mt-1 w-fit" role="group" aria-label={t("类型")}>
          <button type="button" aria-pressed={report} disabled={busy || noDepartments} onClick={() => setKind("report")}>{t("汇报@kind")}</button>
          <button type="button" aria-pressed={!report} disabled={busy} onClick={() => setKind("proposal")}>{t("方案@kind")}</button>
        </div>
        {noDepartments && (
          <p className="note mt-3">
            <Link href="/settings/departments" className="link" onClick={onClose}>{t("先在 设置 → 部门 里建部门")}</Link>
          </p>
        )}
      </div>
      {report && options !== null && !noDepartments && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-semibold">
            {t("部门")}
            <select value={deptId} disabled={busy} className="input mt-1 block"
              onChange={(e) => { setDeptId(e.target.value); setPeriod(options.departments.find((d) => d.id === e.target.value)?.period ?? ""); }}>
              {options.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold">
            {t("时间段")}
            <input required value={period} disabled={busy} onChange={(e) => setPeriod(e.target.value)} className="input mt-1 block" />
          </label>
        </div>
      )}
      {error && <p className="note-warn">{translateMsg(lang, error)}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>{t("取消")}</button>
        <button type="submit" className="btn-primary" disabled={!ready || busy}>{busy ? t("正在创建…") : t("创建并进入工作台")}</button>
      </div>
    </form>
  );
}
