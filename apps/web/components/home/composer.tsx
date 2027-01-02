"use client";
import { UserError } from "@/lib/errors";
import { attachFile, uploadProblem } from "@/lib/upload-client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, Plus, X } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import { provisionalTitle, saveFirstTurn, type FirstTurn } from "@/lib/first-turn";
import { clearHomeDraft, readHomeDraft, saveHomeDraft } from "@/lib/home-draft";
import { MAX_MESSAGE } from "@/lib/message-limit";
import { UPLOAD_ACCEPT } from "@/lib/extract/formats";
import { startReport } from "@/app/(admin)/slides/actions";
import { startPage } from "@/app/(admin)/pages/actions";
import { getTheme } from "@webdeck/deck";
import { MoneyNote } from "@/components/money-note";
import { Said } from "@/components/said";
import { NewProjectButton } from "@/components/shell/new-project";
import { Dialog } from "@/components/studio/dialog";
import { WithButton } from "@/components/studio/with-button";
import { ThemeGrid } from "@/components/theme-grid";
import { GrowingTextarea } from "@/components/growing-textarea";
import type { DeckKind } from "@/lib/kinds";
import type { Money } from "@/lib/receipt";
import { msg, readMessage, sentence, type AiState, type Message } from "@/lib/i18n/errors";
import { noAnswer } from "@/lib/no-answer";

const noSubscribe = () => () => {};
const MAX_FILES = 10;
/** Long enough to see that files were left out before the studio opens, where they stay listed with the reason. */
const FAILED_NOTICE_MS = 2000;

/** The last call was refused for the site's own reason. Sending stays open: the next one may work, and that ends this notice. */
const MAY_FAIL = "目前官网有问题，AI 可能写不了。你可以照常发送试试，写好的文字会保留。";

/** What the sentence makes, and where its studio lives; the studio writes the first version from the sentence and files. */
type Kind = DeckKind;
const KINDS: { kind: Kind; label: string; studio: string; fromFiles: string }[] = [
  { kind: "slides", label: "幻灯片", studio: "/slides/", fromFiles: "根据这些文件做一份幻灯片" },
  { kind: "page", label: "自由页面", studio: "/pages/", fromFiles: "根据这些文件做一份网页" },
];

/**
 * The /home pill: one sentence, with files if there are any, creates a project and opens its studio, where the AI writes
 * it. Until then the entry survives a reload, in this browser and for this account. The caller keys it on `userId`, so
 * one account's text is never saved as another's.
 */
export function Composer({ userId, space, ai, money, brand, defaultTheme }: { userId: string; space: string; ai: AiState; money: Money | null; brand: { primary?: string; secondary?: string }; defaultTheme: string }) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<Message | null>(null);
  /** How often send was refused for the balance. */
  const [refusals, setRefusals] = useState(0);
  const [failed, setFailed] = useState<{ name: string; reason: Message }[]>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Kind>("slides");
  const [theme, setTheme] = useState(defaultTheme);
  const [picking, setPicking] = useState(false);
  const chosen = KINDS.find((k) => k.kind === kind)!;
  const picker = useRef<HTMLInputElement>(null);
  /** Names of files chosen before a reload, which the browser could not keep. */
  const [missing, setMissing] = useState<string[]>([]);
  const [restored, setRestored] = useState(false);
  const [keepsText, setKeepsText] = useState(true);

  // The server cannot see the draft, so it is read in the render after hydration, whose own render has to match the server's.
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  if (hydrated && !restored) {
    setRestored(true);
    try {
      const draft = readHomeDraft(localStorage, userId);
      if (draft) {
        setText(draft.text);
        setKind(draft.kind);
        if (draft.theme) setTheme(draft.theme);
        setMissing(draft.files);
      }
    } catch { setKeepsText(false); }
  }
  useEffect(() => {
    if (!restored) return;
    try {
      saveHomeDraft(localStorage, userId, { text, kind, theme: theme === defaultTheme ? null : theme, files: [...missing, ...files.map((f) => f.name)] });
    } catch { /* no storage: the text lasts as long as the page */ }
  }, [restored, userId, text, kind, theme, defaultTheme, files, missing]);

  const changeText = (s: string) => {
    setText(s);
    setError(null);
    if (!s) setMissing([]);
  };

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    const all = [...files, ...Array.from(list)];
    setFiles(all.slice(0, MAX_FILES));
    setExtra(all.slice(MAX_FILES).map((f) => f.name));
    setMissing((names) => names.filter((n) => !all.some((f) => f.name === n)));
  };

  async function start() {
    // files alone are a request too: the sentence nobody typed is filled in
    const message = text.trim() || (files.length ? t(chosen.fromFiles) : "");
    if (ai === "unconfigured" || !message || busy) return;
    setFailed([]);
    if (message.length > MAX_MESSAGE) {
      setError(msg("turn.tooLong", { n: message.length, max: MAX_MESSAGE }));
      return;
    }
    setError(null);
    setBusy(true);
    let r: { id: string } | { error: Message };
    try {
      const title = provisionalTitle(message);
      r = kind === "page" ? await startPage(space, { title, auto: true, aiWrites: true }) : await startReport(space, { title, auto: true, theme, aiWrites: true });
    } catch (e) {
      r = { error: noAnswer(e, "save.unknown") };
    }
    if ("error" in r) {
      setError(r.error);
      setBusy(false);
      if (r.error.code === "balance.low") {
        setRefusals((n) => n + 1);
        router.refresh(); // the balance shown is from before
      }
      return;
    }
    const attachments: { id: string; name: string }[] = [];
    const lost: FirstTurn["failed"] = [];
    for (const file of files) {
      let id: string | undefined;
      try {
        const res = await attachFile(`/api/slides/${r.id}/files`, file, space);
        const json = await res.json().catch(() => ({}));
        id = json.fileId;
        if (!res.ok || json.status === "failed" || !json.fileId) throw new UserError(readMessage(json.error));
        attachments.push({ id: json.fileId, name: json.name ?? file.name });
      } catch (e) {
        lost.push({ id, name: file.name, reason: uploadProblem(e) });
      }
    }
    try {
      saveFirstTurn(localStorage, userId, r.id, { message, attachments, failed: lost });
      clearHomeDraft(localStorage, userId);
    } catch { /* no storage: the studio opens without a first turn, and the draft stays */ }
    if (lost.length) {
      setFailed(lost);
      await new Promise((res) => setTimeout(res, FAILED_NOTICE_MS));
    }
    router.push(chosen.studio + r.id);
  }

  const tooLittle = error?.code === "balance.low";
  return (
    <form onSubmit={(e) => { e.preventDefault(); void start(); }}>
      {ai === "down" && <p id="ai-unavailable" className="note-warn mb-3">{t(MAY_FAIL)}</p>}
      {ai === "unconfigured" && (
        <p id="ai-unavailable" className="note-warn mb-3">
          {t("AI 暂时用不了，现在不能生成。这不是你的问题，请稍后再来；如果一直这样，请联系技术支持。")}{lang === "zh" ? "" : " "}
          <WithButton sentence={t("你也可以{button}。")} button={<NewProjectButton className="link">{t("新建工程自己写")}</NewProjectButton>} />
          {keepsText && <span className="block">{t("你写的文字会保留在这个浏览器里，文件到时需要重新添加。")}</span>}
        </p>
      )}
      <Pill
        text={text} onText={changeText} dragging={dragging} busy={busy} onPick={() => picker.current?.click()} ready={ai !== "unconfigured" && (!!text.trim() || files.length > 0)} describedBy={ai === "ok" ? undefined : "ai-unavailable"}
        dropHandlers={{
          onDragOver: (e) => { e.preventDefault(); setDragging(true); },
          onDragLeave: () => setDragging(false),
          onDrop: (e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); },
        }}
      />
      {money && <div className="mt-2"><MoneyNote money={money} has={null} refusal={tooLittle ? error : null} presses={refusals} /></div>}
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
        <Link href="/pages/import" className="ml-auto px-2 text-sm text-muted underline-offset-4 hover:underline">{t("已有做好的网页？粘贴或上传")}</Link>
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

      {missing.length > 0 && <p className="note-warn mt-3">{t("刷新后文件没有保留，请重新添加：{names}", { names: missing.join("、") })}</p>}
      {extra.length > 0 && <p className="note-warn mt-3">{t("一次最多 {n} 个文件，这些没有收下：{names}", { n: MAX_FILES, names: extra.join("、") })}</p>}
      {failed.length > 0 && (
        <div className="note-warn mt-3">
          {t("这些文件没有读出来，没有带上：")}
          {failed.map((f, i) => <div key={`${f.name}-${i}`}>{f.name} · {sentence(lang, f.reason)}</div>)}
        </div>
      )}
      {error && !tooLittle && <p className="note-warn mt-3"><Said message={error} /></p>}
    </form>
  );
}

function Pill({ text, onText, dragging, busy, onPick, ready, describedBy, dropHandlers }: {
  /** It can be sent: the AI is set up, and there is a sentence or files. */
  ready: boolean;
  describedBy?: string;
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
      className={`composer-shadow flex min-h-[60px] items-end gap-1.5 rounded-[30px] border border-line pl-2 pr-2.5 focus-within:border-text lg:min-h-[68px] ${dragging ? "bg-surface" : "bg-background"}`}>
      <button type="button" onClick={onPick} disabled={busy} aria-label={t("添加文件")}
        className="mb-[10px] flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover lg:mb-[13px]"><Plus size={20} /></button>
      {busy ? (
        <span className="min-w-0 flex-1 truncate px-2 py-[17px] text-base text-muted lg:py-[20px] lg:text-[17px]">{t("正在创建…")}</span>
      ) : (
        <GrowingTextarea value={text} onChange={(e) => onText(e.target.value)} aria-label={t("要做什么")} aria-describedby={describedBy}
          placeholder={t("说一句要做什么，拖入 Word、Excel、PPT、PDF…")}
          className="max-h-[40dvh] text-ellipsis px-2 py-[17px] text-base text-text placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap lg:py-[20px] lg:text-[17px]" />
      )}
      <button type="submit" disabled={busy || !ready} aria-label={t("发送")}
        className="mb-[10px] flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-text text-background lg:mb-[13px] disabled:cursor-not-allowed disabled:bg-send"><ArrowUp size={20} /></button>
    </div>
  );
}
