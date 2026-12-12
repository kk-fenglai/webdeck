"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useLang, useT } from "@/components/i18n";
import { translateMsg } from "@/lib/i18n/core";
import { Dialog } from "@/components/studio/dialog";
import { reportOptions, startReport } from "@/app/(admin)/reports/actions";
import { startProposal } from "@/app/(admin)/decks/actions";

const NEW_PROJECT_EVENT = "shell:new-project";

type Kind = "page" | "proposal";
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

/** Name and kind; a web page may be filed under a department, which makes it that department's report. Creates the project and opens its studio. */
function NewProjectForm({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<Kind>("page");
  const [options, setOptions] = useState<Options | null>(null);
  const [deptId, setDeptId] = useState("");
  const [period, setPeriod] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    reportOptions().then((o) => { if (live) setOptions(o); }).catch(() => { /* no departments to offer; a page needs none */ });
    return () => { live = false; };
  }, []);

  const page = kind === "page";
  const departments = options?.departments ?? [];
  const ready = title.trim() !== "" && (!page || deptId === "" || period.trim() !== "");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    let r: { id: string } | { error: string };
    try {
      r = page ? await startReport({ departmentId: deptId || null, period, title }) : await startProposal({ title });
    } catch {
      r = { error: "创建失败，请重试" };
    }
    if ("error" in r) { setError(r.error); setBusy(false); return; }
    router.push(page ? `/reports/${r.id}` : `/decks/${r.id}`);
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
          <button type="button" aria-pressed={page} disabled={busy} onClick={() => setKind("page")}>{t("网页@kind")}</button>
          <button type="button" aria-pressed={!page} disabled={busy} onClick={() => setKind("proposal")}>{t("方案@kind")}</button>
          {/* a free page is named and filed on its own form, then written with the AI in its studio */}
          <button type="button" aria-pressed={false} disabled={busy} onClick={() => { onClose(); router.push("/pages/new"); }}>{t("自由页面")}</button>
        </div>
      </div>
      {page && departments.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-semibold">
            {t("部门（可不选）")}
            <select value={deptId} disabled={busy} className="input mt-1 block"
              onChange={(e) => { setDeptId(e.target.value); setPeriod(departments.find((d) => d.id === e.target.value)?.period ?? ""); }}>
              <option value="">{t("不归入部门")}</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          {deptId !== "" && (
            <label className="block text-sm font-semibold">
              {t("时间段")}
              <input required value={period} disabled={busy} onChange={(e) => setPeriod(e.target.value)} className="input mt-1 block" />
            </label>
          )}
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
