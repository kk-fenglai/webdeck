"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FileText, Play, X } from "lucide-react";
import { buildDeck, themeIndex, type DeckChart, type DeckData, type DeckValue } from "@webdeck/deck";
import { useLang, useT } from "@/components/i18n";
import { translateMsg } from "@/lib/i18n/core";
import { ReportChat } from "@/components/report-chat";
import { ReportDataPanel } from "@/components/report-data-panel";
import { ReportInfo } from "@/components/report-info";
import { VersionList } from "@/components/report-menus";
import { ShareDialog, type ReportAccess } from "@/components/share-dialog";
import { StudioShell } from "@/components/studio/studio-shell";
import { useHistory } from "@/components/studio/use-history";
import { Canvas, type PreviewMode } from "@/components/studio/canvas";
import { Dialog } from "@/components/studio/dialog";
import { MoreMenu } from "@/components/studio/more-menu";
import { PanelComposer } from "@/components/studio/panel-composer";
import { STUDIO_KINDS, resolveStudioQuery, type DialogKey, type PanelKey } from "@/lib/studio-kinds";
import { can } from "@/lib/reports/permissions-core";
import { reportSlides } from "@/lib/reports/turn";
import { markFailedTurns, parseSse, previewMarkdown, streamingData } from "@/lib/reports/studio";
import { deleteReport, saveReportText, setReportTheme, submitReport } from "@/app/(admin)/reports/actions";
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
  /** `departmentId` is null for a web page that is not filed under a department; such a page cannot be submitted. */
  deck: { id: string; title: string; theme: string; lang: string; period: string; departmentId: string | null; department: string; owner: string; submitted: boolean };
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
  /** The page URL's query; old ?tab= values open the matching panel or dialog. */
  initialQuery: Record<string, string | undefined>;
};

type Attachment = { key: string; name: string; id?: string; status: "uploading" | "ready" | "failed"; error?: string };

const THROTTLE_MS = 150;

/** The report studio: pages and source files on the left, the live slide in the middle, AI chat and the slide's data on the right. */
export function ReportStudio(props: StudioProps) {
  const t = useT();
  const { lang } = useLang();
  const { deck, access } = props;
  const ctx = { docDefaults: access.docDefaults, space: access.space };
  const canEdit = can(access.level, "edit", ctx);
  const canDownload = can(access.level, "download", ctx);
  const canManage = can(access.level, "manage", ctx);
  const [markdown, setMarkdown] = useState(props.markdown);
  const [data, setData] = useState(props.data);
  const [theme, setTheme] = useState(deck.theme);
  const [messages, setMessages] = useState(props.messages);
  const [files, setFiles] = useState(props.files);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [turnError, setTurnError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [mode, setMode] = useState<PreviewMode>("web");
  const [submitted, setSubmitted] = useState(deck.submitted);
  const [query] = useState(() => resolveStudioQuery("report", props.initialQuery));
  const [panel, setPanel] = useState<PanelKey>(query.panel);
  const [dialog, setDialog] = useState<DialogKey | null>(query.dialog);
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const router = useRouter();

  // Text can be edited in place by whoever may edit and may select text in the preview; not while a turn streams.
  const editable = canEdit && canDownload;
  const shownMarkdown = turn ? previewMarkdown(markdown, turn.slides, turn.slideIndex) : markdown;
  const shownData = useMemo(() => (turn ? streamingData(data, turn.values, turn.charts) : data), [turn, data]);
  const build = useMemo(() => {
    try {
      return { ...buildDeck(shownMarkdown, { meta: { title: deck.title, lang: deck.lang, theme }, brand: props.brand, data: shownData, fileNames: files, editable: editable && !turn }), md: shownMarkdown };
    } catch (e) {
      return { html: `<pre>${(e as Error).message}</pre>`, slides: 0, slideTitles: [] as string[], md: shownMarkdown };
    }
  }, [shownMarkdown, shownData, files, theme, deck.title, deck.lang, props.brand, editable, turn]);

  // Throttle iframe reloads while slides stream in.
  // The page and the Markdown it was built from travel together, so the preview knows which source it shows.
  const [shown, setShown] = useState({ html: build.html, md: build.md });
  const lastSwap = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, THROTTLE_MS - (Date.now() - lastSwap.current));
    const timer = setTimeout(() => { lastSwap.current = Date.now(); setShown({ html: build.html, md: build.md }); }, wait);
    return () => clearTimeout(timer);
  }, [build.html, build.md]);

  // Text edited in place is saved a second after the last change. `unsaved` is the newest Markdown not yet on the server.
  const [saveState, setSaveState] = useState<"idle" | "pending" | "saved" | "failed">("idle");
  const unsaved = useRef<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const flush = () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const next = unsaved.current;
    if (next === null) return saving.current;
    // one save at a time, in order, so an older save cannot land after a newer one
    saving.current = saving.current.then(async () => {
      const ok = await saveReportText(deck.id, next).then((r) => r.ok, () => false);
      if (unsaved.current !== next) return;
      if (ok) unsaved.current = null;
      setSaveState(ok ? "saved" : "failed");
    });
    return saving.current;
  };
  const history = useHistory(markdown, (next) => {
    setMarkdown(next);
    unsaved.current = next;
    setSaveState("pending");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void flush(), 1000);
  }, editable && !turn);
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => { if (unsaved.current !== null) { void flush(); e.preventDefault(); } };
    window.addEventListener("beforeunload", onLeave);
    return () => { window.removeEventListener("beforeunload", onLeave); void flush(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- flush only reads refs
  }, []);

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
    // the turn starts from the Markdown on the server; text edited a moment ago must be there first
    await flush();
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
      const lost = firstTurn.current?.failed ?? [];
      if (lost.length) setAttachments(lost.map((f, i) => ({ key: `first-${i}`, name: f.name, status: "failed", error: f.reason })));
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

  async function upload(list: FileList | File[]) {
    for (const file of Array.from(list)) {
      const key = `${file.name}-${Date.now()}-${Math.random()}`;
      setAttachments((xs) => [...xs, { key, name: file.name, status: "uploading" }]);
      const body = new FormData();
      body.append("file", file);
      try {
        const res = await fetch(`/api/reports/${deck.id}/files`, { method: "POST", body });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || t("上传失败"));
        if (json.status === "failed") throw new Error(json.error || "读取失败");
        setFiles((x) => ({ ...x, [json.fileId]: json.name }));
        setAttachments((xs) => xs.map((a) => (a.key === key ? { ...a, id: json.fileId, status: "ready" } : a)));
      } catch (e) {
        setAttachments((xs) => xs.map((a) => (a.key === key ? { ...a, status: "failed", error: (e as Error).message } : a)));
      }
    }
  }

  const uploading = attachments.some((a) => a.status === "uploading");
  const sendComposer = () => {
    const ready = attachments.filter((a) => a.status === "ready" && a.id).map((a) => ({ id: a.id!, name: a.name }));
    // files alone are a request too: the sentence nobody typed is filled in
    const message = text.trim() || (ready.length ? t(hasContent ? "用上这些文件，更新这份网页" : "根据这些文件做一份网页") : "");
    if (!canEdit || turn !== null || uploading || !message) return;
    void send(message, ready, current);
    setText("");
    setAttachments([]);
  };

  const remove = async () => {
    if (!window.confirm(t("删除后无法恢复，对外链接也会失效。确定删除这份汇报？"))) return;
    try {
      const r = await deleteReport(deck.id); // redirects on success
      if (!r.ok) window.alert(t(r.error));
    } catch (e) {
      if (e && typeof e === "object" && "digest" in e) throw e; // the success redirect
      window.alert(t("删除失败，请重试"));
    }
  };

  const timeline = markFailedTurns(messages);
  const generating = turn !== null;
  const hasContent = !!markdown.trim();
  const kind = STUDIO_KINDS.report;
  const label = (key: string) => t(kind.more.find((m) => m.key === key)?.label ?? key);

  const moreItems = [
    { key: "share", label: t("分享"), narrow: true, onSelect: () => setDialog("share") },
    ...(deck.departmentId ? [{ key: "submit", label: t(submitted ? "已提交" : "提交"), narrow: true, disabled: submitted || !canEdit || generating || !hasContent, onSelect: () => void submit() }] : []),
    { key: "versions", label: label("versions"), onSelect: () => setDialog("versions") },
    ...(canDownload && hasContent ? [{ key: "download", label: label("download"), href: `/api/decks/${deck.id}/preview?download=1` }] : []),
    ...(canEdit ? [{ key: "theme", label: label("theme"), onSelect: () => setDialog("theme") }] : []),
    { key: "info", label: label("info"), onSelect: () => setDialog("info") },
    ...(canManage ? [{ key: "delete", label: label("delete"), danger: true, onSelect: () => void remove() }] : []),
  ];

  const actions = (
    <>
      {saveState === "failed" ? (
        <button type="button" onClick={() => void flush()} className="text-xs font-semibold underline max-sm:hidden">{t("保存失败")} · {t("重试")}</button>
      ) : saveState !== "idle" && (
        <span role="status" className="text-xs text-muted max-sm:hidden">{t(saveState === "pending" ? "保存中…" : "已保存")}</span>
      )}
      <MoreMenu items={moreItems} />
      <ShareDialog deckId={deck.id} access={access} publication={props.publication} empty={!hasContent}
        open={dialog === "share"} onOpenChange={(o) => setDialog(o ? "share" : null)} />
      {!deck.departmentId ? null : submitted ? (
        <button type="button" disabled aria-label={t("已提交")} className="btn-ghost h-9 gap-1.5 px-3 max-sm:hidden">
          <Check size={16} /><span>{t("已提交")}</span>
        </button>
      ) : (
        <button type="button" disabled={!canEdit || generating || !hasContent} onClick={submit} aria-label={t("提交")} className="btn-ghost h-9 gap-1.5 px-3 max-sm:hidden">
          <Check size={16} /><span>{t("提交")}</span>
        </button>
      )}
      <button type="button" disabled={!hasContent} aria-label={t(kind.primary)} className="btn-primary h-9 gap-1.5 px-3"
        onClick={() => window.open(`/api/decks/${deck.id}/preview?mode=present`, "_blank", "noopener")}>
        <Play size={16} /><span className="hidden sm:inline">{t(kind.primary)}</span>
      </button>
    </>
  );

  const fileList = Object.entries(files);
  const assets = fileList.length > 0 && (
    <div className="pb-3">
      <div className="px-5 pb-1.5 pt-4 text-xs text-muted">{t("素材")}</div>
      <ul className="flex flex-col gap-0.5 px-3">
        {fileList.map(([id, name]) => (
          <li key={id} title={name} className="flex h-9 items-center gap-2.5 px-2.5 text-sm">
            <FileText size={16} className="shrink-0 text-muted" />
            <span className="min-w-0 truncate">{name}</span>
          </li>
        ))}
      </ul>
    </div>
  );

  const panels = [
    {
      key: "ai" as const, label: t(kind.panels[0].label),
      body: <ReportChat canEdit={canEdit} messages={timeline} turn={turn} turnError={turnError}
        onRetry={(m) => void send(m.content, m.attachments.filter((a) => a.name), m.slideIndex, m.id)} />,
    },
    {
      key: "data" as const, label: t(kind.panels[1].label),
      body: current !== null ? (
        <ReportDataPanel deckId={deck.id} index={current} slide={slides[current] ?? ""} data={shownData}
          files={files} people={props.people} canEdit={canEdit} onSaved={setData} />
      ) : (
        <p className="px-4 pt-1 text-sm text-muted">{t("选一页查看它用到的数字")}</p>
      ),
    },
  ];

  const chips = attachments.length > 0 && (
    <div className="flex flex-wrap gap-1.5 px-1">
      {attachments.map((a) => (
        <span key={a.key} title={a.error && translateMsg(lang, a.error)} className="inline-flex h-8 max-w-full items-center gap-1 rounded-full bg-surface pl-3 pr-1 text-xs">
          <span className="truncate">{a.name}{a.status === "uploading" ? ` · ${t("上传中")}` : a.status === "failed" ? ` · ${a.error ? translateMsg(lang, a.error) : t("失败")}` : ""}</span>
          <button type="button" aria-label={t("移除")} onClick={() => setAttachments((xs) => xs.filter((x) => x.key !== a.key))}
            className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover"><X size={14} /></button>
        </span>
      ))}
    </div>
  );

  const composer = (
    <div className={`rounded-[28px] ${dragging ? "bg-surface" : ""}`}
      onDragOver={(e) => { if (!canEdit) return; e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { if (!canEdit) return; e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); }}>
      <PanelComposer value={text} onChange={setText} onSubmit={sendComposer} disabled={!canEdit} busy={generating || uploading}
        placeholder={t("说一句话让 AI 改，或拖入文件…")}
        selectedLabel={current !== null ? t("正在改 第 {n} 页", { n: current + 1 }) : null} onClearSelected={() => setSelected(null)}
        onFiles={(f) => void upload(f)} attachments={chips} sendEmpty={attachments.some((a) => a.status === "ready")} />
    </div>
  );

  return (
    <>
      <StudioShell
        back={{ href: "/home", label: t("工程") }}
        title={deck.title}
        subtitle={[deck.department, deck.period].filter(Boolean).join(" · ")}
        actions={actions}
        pages={build.slideTitles}
        current={current}
        onSelect={setSelected}
        assets={assets || undefined}
        canvas={
          <Canvas html={shown.html} mode={mode} onMode={setMode} current={current} onSelect={setSelected}
            viewOnly={!canDownload} watermark={props.watermark}
            edit={editable ? { source: shown.md, onSource: history.edit, locked: generating, undo: history.undo, redo: history.redo, save: () => void flush(), data: () => setPanel("data") } : undefined}
            empty={build.slides ? undefined : (
              <p className="self-center text-base text-muted">{t(generating ? "正在读材料…" : canEdit ? "还没有内容。在右边说一句话，或拖入文件。" : "还没有内容。")}</p>
            )} />
        }
        panels={panels}
        panel={panel}
        onPanel={setPanel}
        composer={canEdit ? composer : undefined}
      />

      <Dialog open={dialog === "versions"} onClose={() => setDialog(null)} title={label("versions")}>
        <VersionList versions={props.versions} />
      </Dialog>

      <Dialog open={dialog === "theme"} onClose={() => setDialog(null)} title={label("theme")}>
        <ul role="listbox" aria-label={t("主题")} className="flex flex-col gap-0.5 p-2">
          {themeIndex.map((x) => (
            <li key={x.slug}>
              <button type="button" role="option" aria-selected={x.slug === theme} disabled={!canEdit}
                className={`flex h-11 w-full items-center gap-2 rounded-full px-4 text-left text-sm hover:bg-hover disabled:cursor-not-allowed ${x.slug === theme ? "bg-surface" : ""}`}
                onClick={() => { setDialog(null); if (x.slug !== theme) void changeTheme(x.slug); }}>
                <span className="shrink-0 font-semibold">{x.name}</span>
                <span className="min-w-0 truncate text-muted">{x.tagline}</span>
              </button>
            </li>
          ))}
        </ul>
      </Dialog>

      <Dialog open={dialog === "info"} onClose={() => setDialog(null)} title={label("info")}>
        <ReportInfo key={`${deck.title}|${deck.departmentId}|${deck.period}`} deck={deck} canEdit={canEdit} canManage={canManage} onSaved={() => setDialog(null)} />
      </Dialog>
    </>
  );
}
