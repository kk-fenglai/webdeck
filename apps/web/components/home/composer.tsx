"use client";
import { attachFile } from "@/lib/upload-client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ArrowUp, Plus, X } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import { translateMsg } from "@/lib/i18n/core";
import { provisionalTitle, saveFirstTurn } from "@/lib/first-turn";
import { UPLOAD_ACCEPT } from "@/lib/extract/formats";
import { startReport } from "@/app/(admin)/slides/actions";
import { startPage } from "@/app/(admin)/pages/actions";
import { getTheme } from "@webdeck/deck";
import { Dialog } from "@/components/studio/dialog";
import { ThemeGrid } from "@/components/theme-grid";
import type { DeckKind } from "@/lib/kinds";

const MAX_FILES = 10;
/** Long enough to see that files were left out before the studio opens, where they stay listed with the reason. */
const FAILED_NOTICE_MS = 2000;

/** What the sentence makes, and where its studio lives; the studio writes the first version from the sentence and files. */
type Kind = DeckKind;
const KINDS: { kind: Kind; label: string; studio: string; fromFiles: string }[] = [
  { kind: "slides", label: "幻灯片", studio: "/slides/", fromFiles: "根据这些文件做一份幻灯片" },
  { kind: "page", label: "自由页面", studio: "/pages/", fromFiles: "根据这些文件做一份网页" },
];

/** The /home pill: one sentence, with files if there are any, creates a project and opens its studio, where the AI writes it. */
export function Composer({ aiAvailable, brand, defaultTheme }: { aiAvailable: boolean; brand: { primary?: string; secondary?: string }; defaultTheme: string }) {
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
  const [kind, setKind] = useState<Kind>("slides");
  const [theme, setTheme] = useState(defaultTheme);
  const [picking, setPicking] = useState(false);
  const chosen = KINDS.find((k) => k.kind === kind)!;
  const picker = useRef<HTMLInputElement>(null);

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    const all = [...files, ...Array.from(list)];
    setFiles(all.slice(0, MAX_FILES));
    setExtra(all.slice(MAX_FILES).map((f) => f.name));
  };

  async function start() {
    // files alone are a request too: the sentence nobody typed is filled in
    const message = text.trim() || (files.length ? t(chosen.fromFiles) : "");
    if (!message || busy) return;
    setFailed([]);
    if (!aiAvailable) { setError("未配置 AI 密钥，无法生成"); return; }
    setError(null);
    setBusy(true);
    let r: { id: string } | { error: string };
    try {
      const title = provisionalTitle(message);
      r = kind === "page" ? await startPage({ title }) : await startReport({ title, theme });
    } catch {
      r = { error: "创建失败，请重试" };
    }
    if ("error" in r) { setError(r.error); setBusy(false); return; }
    const attachments: { id: string; name: string }[] = [];
    const lost: { name: string; reason: string }[] = [];
    for (const file of files) {
      try {
        const res = await attachFile(`/api/slides/${r.id}/files`, file);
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
    router.push(chosen.studio + r.id);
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
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="lang w-fit" role="group" aria-label={t("类型")}>
          {KINDS.map((k) => (
            <button key={k.kind} type="button" aria-pressed={kind === k.kind} disabled={busy} onClick={() => { setKind(k.kind); setError(null); }}>{t(k.label)}</button>
          ))}
        </div>
        {kind === "slides" && (
          <div className="lang w-fit">
            <button type="button" disabled={busy} aria-haspopup="dialog" onClick={() => setPicking(true)}>{t("风格")} · {getTheme(theme).name}</button>
          </div>
        )}
      </div>
      <Dialog open={picking} onClose={() => setPicking(false)} title={t("风格")}>
        <ThemeGrid value={theme} brand={brand} onPick={(slug) => { setTheme(slug); setPicking(false); }} />
      </Dialog>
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
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-text text-background disabled:cursor-not-allowed disabled:bg-send"><ArrowUp size={20} /></button>
    </div>
  );
}
