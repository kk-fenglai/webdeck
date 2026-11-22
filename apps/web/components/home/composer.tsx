"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { ArrowUp, Plus, X } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import { translateMsg } from "@/lib/i18n/core";
import { saveFirstTurn } from "@/lib/first-turn";
import { startReport } from "@/app/(admin)/reports/actions";
import { generateDeck } from "@/app/(admin)/decks/actions";

export type ComposerDepartment = { id: string; name: string; period: string; periods?: string[] };
type Kind = "report" | "proposal";

const ACCEPT = ".docx,.xlsx,.xls,.csv,.pdf,.txt,.md";
const KIND_COOKIE = "project_kind";
/** Long enough to read which files were left out before the studio opens. */
const FAILED_NOTICE_MS = 2000;
/** The proposal brief, kept while generateDeck runs so an error redirect back to /home can restore it. */
const BRIEF_KEY = "home_brief";

/** The /home pill: one sentence (plus files for a report) creates a project and opens it. */
export function Composer({ departments, defaultDepartment, defaultKind, aiAvailable }: {
  departments: ComposerDepartment[];
  defaultDepartment: string | null;
  defaultKind: Kind;
  aiAvailable: boolean;
}) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [kind, setKind] = useState<Kind>(defaultKind);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const firstDept = departments.find((d) => d.id === defaultDepartment) ?? departments[0];
  const [deptId, setDeptId] = useState(firstDept?.id ?? "");
  const [period, setPeriod] = useState(firstDept?.period ?? "");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  // generateDeck failed and redirected to /home?error=…: put the brief back, and drop ?error so a reload doesn't repeat it
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("error")) return;
    let brief: string | null = null;
    try { brief = sessionStorage.getItem(BRIEF_KEY); sessionStorage.removeItem(BRIEF_KEY); } catch { /* no sessionStorage */ }
    url.searchParams.delete("error");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
    if (brief) void Promise.resolve(brief).then((b) => { setKind("proposal"); setText(b); });
  }, []);

  const report = kind === "report";
  const dept = departments.find((d) => d.id === deptId);
  const periodOptions = dept ? [...new Set([dept.period, ...(dept.periods ?? []), period].filter(Boolean))] : [];

  const chooseKind = (k: Kind) => {
    setKind(k);
    setExpanded(false);
    if (k === "proposal") setFiles([]);
    setError(null);
    try { document.cookie = `${KIND_COOKIE}=${k}; path=/; max-age=31536000; samesite=lax`; } catch { /* cookies blocked: the toggle just isn't remembered */ }
  };

  const addFiles = (list: FileList | null) => {
    if (list?.length) setFiles((xs) => [...xs, ...Array.from(list)]);
  };

  async function start() {
    const message = text.trim();
    if (!message) return;
    setError(null);
    setFailed([]);
    setBusy(true);
    let r: Awaited<ReturnType<typeof startReport>>;
    try {
      r = await startReport({ departmentId: deptId, period });
    } catch {
      r = { error: "创建失败，请重试" };
    }
    if ("error" in r) { setError(r.error); setBusy(false); return; }
    const attachments: { id: string; name: string }[] = [];
    const lost: string[] = [];
    for (const file of files) {
      const body = new FormData();
      body.append("file", file);
      try {
        const res = await fetch(`/api/reports/${r.id}/files`, { method: "POST", body });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.status === "failed" || !json.fileId) throw new Error();
        attachments.push({ id: json.fileId, name: json.name ?? file.name });
      } catch {
        lost.push(file.name);
      }
    }
    try { saveFirstTurn(sessionStorage, r.id, { message, attachments }); } catch { /* no sessionStorage: the studio opens without a first turn */ }
    if (lost.length) {
      setFailed(lost);
      await new Promise((res) => setTimeout(res, FAILED_NOTICE_MS));
    }
    router.push(`/reports/${r.id}`);
  }

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    if (!report) {
      if (!aiAvailable || !text.trim()) { e.preventDefault(); return; }
      try { sessionStorage.setItem(BRIEF_KEY, text.trim()); } catch { /* no sessionStorage: nothing to restore */ }
      return;
    }
    e.preventDefault();
    if (!text.trim() || busy) return;
    if (!expanded) { setExpanded(true); return; }
    void start();
  };

  return (
    <form action={report ? undefined : generateDeck} onSubmit={onSubmit} >
      <input type="hidden" name="brief" value={text.trim()} />
      <input type="hidden" name="lang" value={lang === "en" ? "en" : "zh-CN"} />
      <input type="hidden" name="from" value="home" />
      <Pill
        report={report} kind={kind} onKind={chooseKind} text={text} onText={setText} dragging={dragging}
        busy={busy} onPick={() => picker.current?.click()} aiAvailable={aiAvailable}
        dropHandlers={report ? {
          onDragOver: (e) => { e.preventDefault(); setDragging(true); },
          onDragLeave: () => setDragging(false),
          onDrop: (e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); },
        } : {}}
      />
      <input ref={picker} type="file" multiple hidden accept={ACCEPT} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />

      {report && files.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 px-2">
          {files.map((f, i) => (
            <span key={`${f.name}-${i}`} className="inline-flex h-8 items-center gap-1 rounded-full bg-surface pl-3 pr-1 text-xs text-text">
              {f.name}
              <button type="button" disabled={busy} aria-label={t("移除")} onClick={() => setFiles((xs) => xs.filter((_, j) => j !== i))}
                className="flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-hover"><X size={14} /></button>
            </span>
          ))}
        </div>
      )}

      {report && expanded && (departments.length === 0 ? (
        <p className="note mt-3">
          <Link href="/settings/departments" className="link">{t("先在 设置 → 部门 里建部门")}</Link>
        </p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2 px-2">
          <select aria-label={t("部门")} className="input w-auto" value={deptId} disabled={busy}
            onChange={(e) => { setDeptId(e.target.value); setPeriod(departments.find((d) => d.id === e.target.value)?.period ?? ""); }}>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <select aria-label={t("时间段")} className="input w-auto" value={period} disabled={busy} onChange={(e) => setPeriod(e.target.value)}>
            {periodOptions.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <button type="submit" className="btn-primary h-10" disabled={busy || !text.trim()}>{busy ? t("正在创建…") : t("开始")}</button>
        </div>
      ))}

      {failed.length > 0 && <p className="note-warn mt-3">{t("这些文件没有读出来，没有带上：{names}", { names: failed.join("、") })}</p>}
      {error && <p className="note-warn mt-3">{translateMsg(lang, error)}</p>}
    </form>
  );
}

function Pill({ report, kind, onKind, text, onText, dragging, busy, onPick, aiAvailable, dropHandlers }: {
  report: boolean;
  kind: Kind;
  onKind: (k: Kind) => void;
  text: string;
  onText: (s: string) => void;
  dragging: boolean;
  busy: boolean;
  onPick: () => void;
  aiAvailable: boolean;
  dropHandlers: React.HTMLAttributes<HTMLDivElement>;
}) {
  const t = useT();
  const { pending } = useFormStatus();
  const waiting = busy || pending;
  const brief = useRef<HTMLInputElement>(null);
  // "New project" links to /home#new. The router focuses this input when it navigates here from another page, but a
  // click made on /home itself, or a hard load, leaves focus where it was, so those two cases are handled here.
  useEffect(() => {
    const focus = () => brief.current?.focus();
    if (window.location.hash === "#new") focus();
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest('a[href$="#new"]')) requestAnimationFrame(focus);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return (
    <div {...dropHandlers}
      className={`composer-shadow flex h-12 items-center gap-1 rounded-[28px] border border-line pl-1 pr-2 focus-within:border-text lg:h-[52px] ${dragging ? "bg-surface" : "bg-background"}`}>
      <div className="lang shrink-0" role="group" aria-label={t("类型")}>
        <button type="button" aria-pressed={kind === "report"} disabled={waiting} onClick={() => onKind("report")}>{t("汇报@kind")}</button>
        <button type="button" aria-pressed={kind === "proposal"} disabled={waiting} onClick={() => onKind("proposal")}>{t("方案@kind")}</button>
      </div>
      {report && (
        <button type="button" onClick={onPick} disabled={waiting} aria-label={t("添加文件")}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover"><Plus size={20} /></button>
      )}
      {pending && !report ? (
        <span className="min-w-0 flex-1 truncate px-2 text-base text-muted">{t("正在生成…")}</span>
      ) : (
        <input ref={brief} id="new" value={text} onChange={(e) => onText(e.target.value)} disabled={waiting} aria-label={t("要做什么")}
          placeholder={t("说一句要做的汇报或方案，拖入 Word、Excel、PDF…")}
          className="h-full min-w-0 flex-1 scroll-mt-48 text-ellipsis bg-transparent px-2 text-base text-text outline-none placeholder:text-placeholder" />
      )}
      {!report && !aiAvailable ? (
        <Link href="/decks/new" className="flex h-9 shrink-0 items-center rounded-full px-3 text-sm font-semibold text-text hover:bg-hover">{t("填写表单新建")}</Link>
      ) : (
        <button type="submit" disabled={waiting || !text.trim()} aria-label={t("发送")}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-send text-background disabled:cursor-not-allowed"><ArrowUp size={20} /></button>
      )}
    </div>
  );
}
