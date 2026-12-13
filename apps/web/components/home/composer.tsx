"use client";
import { attachFile } from "@/lib/upload-client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ArrowUp, Plus, X } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import { translateMsg } from "@/lib/i18n/core";
import { provisionalTitle, saveFirstTurn } from "@/lib/first-turn";
import { UPLOAD_ACCEPT } from "@/lib/extract/formats";
import { startReport } from "@/app/(admin)/reports/actions";
import { startPage } from "@/app/(admin)/pages/actions";

const MAX_FILES = 10;
/** Long enough to see that files were left out before the studio opens, where they stay listed with the reason. */
const FAILED_NOTICE_MS = 2000;

/**
 * What the sentence makes. A report (the default) or a free page is created here and its studio writes the first
 * version from the sentence and files; a proposal opens the proposal form with the sentence as its brief.
 */
type Kind = "report" | "proposal" | "page";
const KINDS: [Kind, string][] = [["report", "汇报@kind"], ["proposal", "方案@kind"], ["page", "自由页面"]];
/** Where each created kind's studio lives. */
const STUDIO: Record<Exclude<Kind, "proposal">, string> = { report: "/reports/", page: "/pages/" };

/** The /home pill: one sentence, with files if there are any, creates a project and opens its studio, where the AI writes it. */
export function Composer({ aiAvailable }: { aiAvailable: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ name: string; reason: string }[]>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Kind>("report");
  const picker = useRef<HTMLInputElement>(null);

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    const all = [...files, ...Array.from(list)];
    setFiles(all.slice(0, MAX_FILES));
    setExtra(all.slice(MAX_FILES).map((f) => f.name));
  };

  async function start() {
    // files alone are a request too: the sentence nobody typed is filled in
    const message = text.trim() || (files.length ? t("根据这些文件做一份网页") : "");
    if (!message || busy) return;
    setFailed([]);
    if (kind === "proposal") {
      // proposals are written from the knowledge base, not from attached files
      if (files.length) { setError("方案不能带文件，请先移除文件"); return; }
      router.push(`/decks/new?brief=${encodeURIComponent(message)}`);
      return;
    }
    if (!aiAvailable) { setError("未配置 AI 密钥，无法生成"); return; }
    setError(null);
    setBusy(true);
    let r: { id: string } | { error: string };
    try {
      const title = provisionalTitle(message);
      r = kind === "page" ? await startPage({ title }) : await startReport({ title });
    } catch {
      r = { error: "创建失败，请重试" };
    }
    if ("error" in r) { setError(r.error); setBusy(false); return; }
    const attachments: { id: string; name: string }[] = [];
    const lost: { name: string; reason: string }[] = [];
    for (const file of files) {
      try {
        const res = await attachFile(`/api/reports/${r.id}/files`, file);
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.status === "failed" || !json.fileId) throw new Error(typeof json.error === "string" ? json.error : "");
        attachments.push({ id: json.fileId, name: json.name ?? file.name });
      } catch (e) {
        lost.push({ name: file.name, reason: (e as Error).message || "上传失败" });
      }
    }
    try { saveFirstTurn(sessionStorage, r.id, { message, attachments, failed: lost }); } catch { /* no sessionStorage: the studio opens without a first turn */ }
    if (lost.length) {
      setFailed(lost);
      await new Promise((res) => setTimeout(res, FAILED_NOTICE_MS));
    }
    router.push(STUDIO[kind] + r.id);
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void start(); }}>
      <Pill
        text={text} onText={setText} dragging={dragging} busy={busy} onPick={() => picker.current?.click()} ready={!!text.trim() || files.length > 0}
        dropHandlers={{
          onDragOver: (e) => { e.preventDefault(); setDragging(true); },
          onDragLeave: () => setDragging(false),
          onDrop: (e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); },
        }}
      />
      <div className="lang mt-3 w-fit" role="group" aria-label={t("类型")}>
        {KINDS.map(([k, name]) => (
          <button key={k} type="button" aria-pressed={kind === k} disabled={busy} onClick={() => { setKind(k); setError(null); }}>{t(name)}</button>
        ))}
      </div>
      <input ref={picker} type="file" multiple hidden accept={UPLOAD_ACCEPT} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />

      {files.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 px-2">
          {files.map((f, i) => (
            <span key={`${f.name}-${i}`} className="inline-flex h-8 items-center gap-1 rounded-full bg-surface pl-3 pr-1 text-xs text-text">
              {f.name}
              <button type="button" disabled={busy} aria-label={t("移除")} onClick={() => { setFiles((xs) => xs.filter((_, j) => j !== i)); setExtra([]); }}
                className="flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-hover"><X size={14} /></button>
            </span>
          ))}
        </div>
      )}

      {extra.length > 0 && <p className="note-warn mt-3">{t("一次最多 {n} 个文件，这些没有收下：{names}", { n: MAX_FILES, names: extra.join("、") })}</p>}
      {failed.length > 0 && (
        <div className="note-warn mt-3">
          {t("这些文件没有读出来，没有带上：")}
          {failed.map((f, i) => <div key={`${f.name}-${i}`}>{f.name} · {translateMsg(lang, f.reason)}</div>)}
        </div>
      )}
      {error && <p className="note-warn mt-3">{translateMsg(lang, error)}</p>}
    </form>
  );
}

function Pill({ text, onText, dragging, busy, onPick, ready, dropHandlers }: {
  /** There is something to send: a sentence, or files. */
  ready: boolean;
  text: string;
  onText: (s: string) => void;
  dragging: boolean;
  busy: boolean;
  onPick: () => void;
  dropHandlers: React.HTMLAttributes<HTMLDivElement>;
}) {
  const t = useT();
  return (
    <div {...dropHandlers}
      className={`composer-shadow flex h-12 items-center gap-1 rounded-[28px] border border-line pl-1 pr-2 focus-within:border-text lg:h-[52px] ${dragging ? "bg-surface" : "bg-background"}`}>
      <button type="button" onClick={onPick} disabled={busy} aria-label={t("添加文件")}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover"><Plus size={20} /></button>
      {busy ? (
        <span className="min-w-0 flex-1 truncate px-2 text-base text-muted">{t("正在创建…")}</span>
      ) : (
        <input value={text} onChange={(e) => onText(e.target.value)} aria-label={t("要做什么")}
          placeholder={t("说一句要做什么，拖入 Word、Excel、PPT、PDF…")}
          className="h-full min-w-0 flex-1 text-ellipsis bg-transparent px-2 text-base text-text outline-none placeholder:text-placeholder" />
      )}
      <button type="submit" disabled={busy || !ready} aria-label={t("发送")}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-send text-background disabled:cursor-not-allowed"><ArrowUp size={20} /></button>
    </div>
  );
}
