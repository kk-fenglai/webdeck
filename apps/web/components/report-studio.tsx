"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildDeck, type DeckChart, type DeckData, type DeckValue } from "@webdeck/deck";
import { useT } from "@/components/i18n";
import { ReportChat } from "@/components/report-chat";
import { ReportPreview } from "@/components/report-preview";
import { ReportDataPanel } from "@/components/report-data-panel";
import { ReportMenus } from "@/components/report-menus";
import { ShareDialog, type ReportAccess } from "@/components/share-dialog";
import { can } from "@/lib/reports/permissions-core";
import { reportSlides } from "@/lib/reports/turn";
import { markFailedTurns, parseSse, previewMarkdown, streamingData } from "@/lib/reports/studio";
import { setReportTheme, submitReport } from "@/app/(admin)/reports/actions";
import { takeFirstTurn, type FirstTurn } from "@/lib/first-turn";

export type StudioMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  slideIndex: number | null;
  attachments: { id: string; name: string }[];
  /** Notes from verification and merging (assistant turns). */
  notices?: string[];
};

/** A chat turn in flight: what has streamed so far. */
export type Turn = { slideIndex: number | null; slides: string[]; values: DeckValue[]; charts: DeckChart[]; reply: string };

export type StudioProps = {
  deck: { id: string; title: string; theme: string; lang: string; period: string; department: string; submitted: boolean };
  markdown: string;
  data: DeckData;
  messages: StudioMessage[];
  /** fileId → name for files still attached to the report (deck_sources). */
  files: Record<string, string>;
  /** userId → display name, for manual-edit marks. */
  people: Record<string, string>;
  me: string;
  /** The viewer's level with the company defaults and space ceiling; what the studio enables follows `can()`. */
  access: ReportAccess;
  /** Watermark text over the preview (space or company setting), or null. */
  watermark: { name: string; date: string } | null;
  brand: { primary?: string; secondary?: string };
  versions: { version: number; note: string; at: string }[];
  publication: { url: string; version: number } | null;
};

const THROTTLE_MS = 150;

/** The report workspace: chat on the left, live preview on the right, the selected slide's data beside it. */
export function ReportStudio(props: StudioProps) {
  const t = useT();
  const { deck, access } = props;
  const ctx = { docDefaults: access.docDefaults, space: access.space };
  const canEdit = can(access.level, "edit", ctx);
  const canDownload = can(access.level, "download", ctx);
  const [markdown, setMarkdown] = useState(props.markdown);
  const [data, setData] = useState(props.data);
  const [theme, setTheme] = useState(deck.theme);
  const [messages, setMessages] = useState(props.messages);
  const [files, setFiles] = useState(props.files);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [turnError, setTurnError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [mode, setMode] = useState<"read" | "present">("present");
  const [submitted, setSubmitted] = useState(deck.submitted);
  const abort = useRef<AbortController | null>(null);
  const router = useRouter();

  const shownMarkdown = turn ? previewMarkdown(markdown, turn.slides, turn.slideIndex) : markdown;
  const shownData = useMemo(() => (turn ? streamingData(data, turn.values, turn.charts) : data), [turn, data]);
  const build = useMemo(() => {
    try {
      return buildDeck(shownMarkdown, { meta: { title: deck.title, lang: deck.lang, theme }, brand: props.brand, data: shownData, fileNames: files });
    } catch (e) {
      return { html: `<pre>${(e as Error).message}</pre>`, slides: 0, slideTitles: [] as string[] };
    }
  }, [shownMarkdown, shownData, files, theme, deck.title, deck.lang, props.brand]);

  // Throttle iframe reloads while slides stream in.
  const [html, setHtml] = useState(build.html);
  const lastSwap = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, THROTTLE_MS - (Date.now() - lastSwap.current));
    const timer = setTimeout(() => { lastSwap.current = Date.now(); setHtml(build.html); }, wait);
    return () => clearTimeout(timer);
  }, [build.html]);

  useEffect(() => () => abort.current?.abort(), []);
  const slides = reportSlides(shownMarkdown);
  const current = selected !== null && selected < build.slides ? selected : null;

  async function send(message: string, attachments: { id: string; name: string }[], slideIndex: number | null, replaceId?: string) {
    const localId = `local-${Date.now()}`;
    const userMsg: StudioMessage = { id: localId, role: "user", content: message, slideIndex, attachments };
    // a failed message the server stored is replaced there too, so it does not come back after a reload
    const retryOf = replaceId && !replaceId.startsWith("local-") ? replaceId : null;
    setMessages((ms) => [...ms.filter((m) => m.id !== replaceId), userMsg]);
    setTurn({ slideIndex, slides: [], values: [], charts: [], reply: "" });
    setTurnError(null);
    const ctrl = new AbortController();
    abort.current = ctrl;
    let finished = false;
    let reply = "";
    let failure: string | null = null;
    try {
      const res = await fetch(`/api/reports/${deck.id}/chat`, {
        method: "POST", headers: { "content-type": "application/json" }, signal: ctrl.signal,
        body: JSON.stringify({ message, slideIndex, attachments: attachments.map((a) => a.id), retryOf }),
      });
      if (!res.ok || !res.body) throw new Error(res.status === 403 ? t("没有修改权限") : t("请求失败（{n}）", { n: res.status }));
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const parsed = parseSse(buf + value);
        buf = parsed.rest;
        for (const ev of parsed.events) {
          const payload = JSON.parse(ev.data);
          if (ev.event === "turn") setMessages((ms) => ms.map((m) => (m.id === localId ? { ...m, id: payload.messageId } : m)));
          else if (ev.event === "data") setTurn((x) => x && { ...x, values: [...x.values, ...payload.values], charts: [...x.charts, ...payload.charts] });
          else if (ev.event === "slide") setTurn((x) => x && { ...x, slides: [...x.slides, payload.markdown] });
          else if (ev.event === "reply") { reply = payload.text; setTurn((x) => x && { ...x, reply }); }
          else if (ev.event === "error") { failure = payload.message; ctrl.abort(); throw new Error(payload.message); }
          else if (ev.event === "done") {
            finished = true;
            setMarkdown(payload.markdown);
            setData(payload.data);
            setMessages((ms) => [...ms, { id: `local-${Date.now()}-a`, role: "assistant", content: reply, slideIndex, attachments: [], notices: payload.notices }]);
            router.refresh(); // version list and link status
          }
        }
      }
      if (!finished) throw new Error(t("连接中断，没有保存"));
    } catch (e) {
      // an abort we started on a model error still reports that error; an abort on unmount reports nothing
      if (failure || !ctrl.signal.aborted) setTurnError(failure ?? (e as Error).message);
    } finally {
      setTurn(null);
      abort.current = null;
    }
  }

  // The composer on /home leaves its sentence and files in sessionStorage; send them once as the first turn.
  // The turn is kept in a ref and sent on a timer so a dev StrictMode remount (which aborts in-flight turns) still sends it.
  const firstTurn = useRef<FirstTurn | null | undefined>(undefined);
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (firstTurn.current === undefined) {
      try { firstTurn.current = takeFirstTurn(sessionStorage, deck.id); } catch { firstTurn.current = null; }
    }
    const turn = firstTurn.current;
    if (!turn || props.messages.length > 0) return;
    const timer = setTimeout(() => { firstTurn.current = null; void sendRef.current(turn.message, turn.attachments, null); }, 0);
    return () => clearTimeout(timer);
  }, [deck.id, props.messages.length]);

  const changeTheme = async (slug: string) => {
    const prev = theme;
    setTheme(slug);
    try { await setReportTheme(deck.id, slug); } catch { setTheme(prev); }
  };

  const submit = async () => {
    try { await submitReport(deck.id); setSubmitted(true); } catch { /* stays a draft */ }
  };

  const timeline = markFailedTurns(messages);
  const generating = turn !== null;
  const btn = "h-8 border border-black px-3 text-[14px]";

  return (
    <div className="bw fixed inset-0 z-50 flex flex-col bg-white text-black">
      <header className="grid h-12 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-b border-black px-4">
        <Link href="/reports" className="justify-self-start text-[14px] hover:underline">{t("← 汇报")}</Link>
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-[15px] font-semibold">{deck.title}</h1>
          <ReportMenus.Versions versions={props.versions} />
        </div>
        <div className="flex items-center gap-2 justify-self-end">
          <ShareDialog deckId={deck.id} access={access} publication={props.publication} empty={!markdown.trim()} />
          {canDownload && markdown.trim() && <a href={`/api/decks/${deck.id}/preview?download=1`} className={`${btn} inline-flex items-center`}>{t("下载")}</a>}
          {submitted ? (
            <span className={`${btn} inline-flex items-center border-dashed`}>{t("已提交")}</span>
          ) : (
            <button type="button" className={`${btn} ${!canEdit || generating || !markdown.trim() ? "border-dashed" : ""}`} disabled={!canEdit || generating || !markdown.trim()} onClick={submit}>{t("提交")}</button>
          )}
          <button type="button" className={`${btn} ${markdown.trim() ? "bg-black text-white" : "border-dashed"}`} disabled={!markdown.trim()}
            onClick={() => window.open(`/api/decks/${deck.id}/preview?mode=present`, "_blank", "noopener")}>{t("开始汇报")}</button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <ReportChat
          deck={deck} theme={theme} onTheme={changeTheme} canEdit={canEdit}
          messages={timeline} turn={turn} turnError={turnError}
          selected={current} onClearSelected={() => setSelected(null)}
          onFileLinked={(f) => setFiles((x) => ({ ...x, [f.id]: f.name }))}
          onSend={send}
        />
        <ReportPreview
          html={html} slides={build.slides} titles={build.slideTitles} mode={mode} onMode={setMode}
          current={current} onSelect={setSelected} generating={generating}
          viewOnly={!canDownload} watermark={props.watermark}
        />
        {current !== null && (
          <ReportDataPanel
            deckId={deck.id} index={current} slide={slides[current] ?? ""} data={shownData}
            files={files} people={props.people} canEdit={canEdit}
            onSaved={setData} onClose={() => setSelected(null)}
          />
        )}
      </div>
    </div>
  );
}
