"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useLang, useT } from "@/components/i18n";
import { Dialog } from "@/components/studio/dialog";
import { startPage } from "@/app/(admin)/pages/actions";
import { reportOptions, startReport } from "@/app/(admin)/slides/actions";
import { sentence, type Message } from "@/lib/i18n/errors";
import { noAnswer } from "@/lib/no-answer";
import type { DeckKind } from "@/lib/kinds";
import { projectHref, projectKindLabel } from "@/lib/projects";

const NEW_PROJECT_EVENT = "shell:new-project";

/** What one can make, each with the sentence that is shown while it is chosen. */
const KINDS: { kind: DeckKind; note: string }[] = [
  { kind: "slides", note: "一页一页的，能放映，也能导出 PDF。" },
  { kind: "page", note: "一整张网页，往下滑着看。" },
];

type Options = Awaited<ReturnType<typeof reportOptions>>;

/** Opens the new-project dialog, which the app sidebar hosts on every admin page. A `label` is its tooltip and its name for screen readers. */
export function NewProjectButton({ className, children, label, onOpen }: { className?: string; children: ReactNode; label?: string; onOpen?: () => void }) {
  return (
    <button type="button" className={className} aria-label={label} title={label} onClick={() => { onOpen?.(); window.dispatchEvent(new Event(NEW_PROJECT_EVENT)); }}>
      {children}
    </button>
  );
}

/** The window itself. An address opens it too: `?new=slides` or `?new=page`, on any admin page, with that kind chosen. */
export function NewProjectDialog({ space }: { space: string }) {
  const t = useT();
  const [kind, setKind] = useState<DeckKind | null>(null);
  const close = () => setKind(null);
  useEffect(() => {
    const show = () => setKind("slides");
    window.addEventListener(NEW_PROJECT_EVENT, show);
    return () => window.removeEventListener(NEW_PROJECT_EVENT, show);
  }, []);
  const asked = useSearchParams().get("new");
  // The address says it once, so that neither loading the page again nor going back brings the window up.
  // On a timer: the router takes over replaceState in an effect of its own, which on the first load runs after this one.
  useEffect(() => {
    if (asked !== "slides" && asked !== "page") return;
    const timer = setTimeout(() => {
      setKind(asked);
      const url = new URL(window.location.href);
      url.searchParams.delete("new");
      window.history.replaceState(null, "", url);
    }, 0);
    return () => clearTimeout(timer);
  }, [asked]);
  return (
    <Dialog open={kind !== null} onClose={close} title={t("新建工程")}>
      {kind && <NewProjectForm space={space} initialKind={kind} onClose={close} />}
    </Dialog>
  );
}

/** Kind, name and an optional department, which makes slides that department's report. Creates the project and opens its studio. */
function NewProjectForm({ space, initialKind, onClose }: { space: string; initialKind: DeckKind; onClose: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [kind, setKind] = useState(initialKind);
  const [title, setTitle] = useState("");
  const [options, setOptions] = useState<Options | null>(null);
  const [deptId, setDeptId] = useState("");
  const [period, setPeriod] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message | null>(null);

  useEffect(() => {
    let live = true;
    reportOptions(space).then((o) => { if (live) setOptions(o); }).catch(() => { /* no departments to offer; a page needs none */ });
    return () => { live = false; };
  }, [space]);

  const departments = options?.departments ?? [];
  const ready = title.trim() !== "" && (kind === "page" || deptId === "" || period.trim() !== "");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    let r: { id: string } | { error: Message };
    try {
      const departmentId = deptId || null;
      r = kind === "page" ? await startPage(space, { departmentId, title }) : await startReport(space, { departmentId, period, title });
    } catch (e) {
      r = { error: noAnswer(e, "save.unknown") };
    }
    if ("error" in r) { setError(r.error); setBusy(false); return; }
    router.push(projectHref({ kind, id: r.id }));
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
          {KINDS.map((k) => (
            <button key={k.kind} type="button" aria-pressed={kind === k.kind} aria-describedby={`new-${k.kind}`} disabled={busy} onClick={() => { setKind(k.kind); setError(null); }}>{t(projectKindLabel(k))}</button>
          ))}
        </div>
        {/* all in one place, and only the chosen one seen: the window keeps its height */}
        <div className="mt-2 grid text-sm text-muted">
          {KINDS.map((k) => (
            <div key={k.kind} className={`col-start-1 row-start-1 ${kind === k.kind ? "" : "invisible"}`}>
              <p id={`new-${k.kind}`}>{t(k.note)}</p>
              {k.kind === "page" && <Link href="/pages/import" onClick={onClose} className="link mt-1 inline-block">{t("已有做好的网页？粘贴或上传")}</Link>}
            </div>
          ))}
        </div>
      </div>
      {departments.length > 0 && (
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
            <label className={`block text-sm font-semibold ${kind === "page" ? "invisible" : ""}`}>
              {t("时间段")}
              <input required value={period} disabled={busy || kind === "page"} onChange={(e) => setPeriod(e.target.value)} className="input mt-1 block" />
            </label>
          )}
        </div>
      )}
      {error && <p className="note-warn">{sentence(lang, error)}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>{t("取消")}</button>
        <button type="submit" className="btn-primary" disabled={!ready || busy}>{busy ? t("正在创建…") : t("创建并进入工作台")}</button>
      </div>
    </form>
  );
}
