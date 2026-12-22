"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FileText, Send } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import { ReportChat } from "@/components/report-chat";
import { pauseStep, SLOW_STEP_MS, SLOW_TURN_MS, type TurnProgress, type TurnStep } from "@/components/turn-status";
import { VersionList } from "@/components/slides-menus";
import type { StudioMessage } from "@/components/slides-studio";
import { ShareDialog, type ReportAccess } from "@/components/share-dialog";
import { AttachmentChips, useAttachments } from "@/components/studio/attachments";
import { Dialog } from "@/components/studio/dialog";
import { CanvasTurn, EmptyCanvas, UnfinishedTurn } from "@/components/studio/canvas-state";
import { heldText, useLock } from "@/components/studio/use-lock";
import { MoreMenu } from "@/components/studio/more-menu";
import { PanelComposer } from "@/components/studio/panel-composer";
import { StudioShell } from "@/components/studio/studio-shell";
import type { LockView } from "@/lib/pages/lock";
import { can } from "@/lib/slides/permissions-core";
import { UserError } from "@/lib/errors";
import { markFailedTurns, parseSse } from "@/lib/slides/studio";
import { watermarkBackground } from "@/lib/slides/sharing";
import { STUDIO_KINDS, resolveStudioQuery, type DialogKey, type PanelKey } from "@/lib/studio-kinds";
import { takeFirstTurn, type FirstTurn } from "@/lib/first-turn";
import { reportOptions } from "@/app/(admin)/slides/actions";
import { deletePage, restorePageVersion, updatePageInfo } from "@/app/(admin)/pages/actions";
import { errorInUrl, msg, readMessage, sentence, type Message } from "@/lib/i18n/errors";

/** Where this studio's own turn is, in the order the server reports it. */
type TurnPhase =
  | { step: "start" } | { step: "thinking" } | { step: "writing"; chars: number }
  | { step: "drawing"; done: number; total: number } | { step: "saving" } | { step: "queued" } | { step: "asked-again" };

type PageStudioProps = {
  deck: { id: string; space: string; title: string; departmentId: string | null; department: string; owner: string };
  messages: StudioMessage[];
  /** fileId → name for files linked to the page. */
  files: Record<string, string>;
  access: ReportAccess;
  watermark: { name: string; date: string } | null;
  /** Newest first. */
  versions: { id: string; version: number; note: string; at: string }[];
  published: { url: string; version: number } | null;
  /** Who edits the page as the page loaded, and its current version. */
  lock: LockView;
  /** Why the last turn failed, as the server recorded it; null when it did not. */
  lastError: Message | null;
  initialQuery: Record<string, string | undefined>;
  /** Server-rendered dialog and panel bodies; null for a viewer, who gets neither. */
  slots: { publish: ReactNode; analytics: ReactNode; answers: ReactNode } | null;
};

/**
 * The free-page studio: the sandboxed preview of the current version in the middle, AI chat and "who viewed" on the
 * right. One person at a time has the AI edit the page; everyone else's composer waits and their preview follows.
 */
export function PageStudio(props: PageStudioProps) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const { deck, access } = props;
  const ctx = { docDefaults: access.docDefaults, space: access.space };
  const canEdit = can(access.level, "edit", ctx);
  const canManage = can(access.level, "manage", ctx);
  const [query] = useState(() => resolveStudioQuery("page", props.initialQuery));
  /** Why a form of the publish dialog came back. */
  const refused = errorInUrl(props.initialQuery.error);
  const [panel, setPanel] = useState<PanelKey>(query.panel);
  const [dialog, setDialog] = useState<DialogKey | null>(query.dialog);
  const [messages, setMessages] = useState(props.messages);
  const [files, setFiles] = useState(props.files);
  const [turn, setTurn] = useState<TurnPhase | null>(null);
  /** When the turn in flight started and last sent something. */
  const [clock, setClock] = useState({ startedAt: 0, heardAt: 0 });
  const [turnError, setTurnError] = useState<Message | null>(null);
  const [versionId, setVersionId] = useState(props.lock.versionId);
  const [text, setText] = useState("");
  const [dragging, setDragging] = useState(false);
  const { attachments, setAttachments, upload, uploading, ready } = useAttachments(`/api/slides/${deck.id}/files`, deck.space, (id, name) => setFiles((x) => ({ ...x, [id]: name })));
  const abort = useRef<AbortController | null>(null);
  const generating = turn !== null;

  // The server's messages replace ours whenever it sends new ones (after a turn, or a colleague's turn), but not mid-turn.
  const [serverMessages, setServerMessages] = useState(props.messages);
  if (props.messages !== serverMessages && !generating) {
    setServerMessages(props.messages);
    setMessages(props.messages);
  }

  const { lock, setLock, refreshLock } = useLock({
    deckId: deck.id, initial: props.lock, ownTurn: generating,
    onRead: (next) => {
      if (next.versionId === versionId) return;
      setVersionId(next.versionId);
      router.refresh(); // messages, versions and link status of the new version
    },
  });

  useEffect(() => () => abort.current?.abort(), []);

  async function send(message: string, sent: { id: string; name: string }[], replaceId?: string) {
    const before = messages;
    const localId = `local-${Date.now()}`;
    // a failed message the server stored is replaced there too, so it does not come back after a reload
    const retryOf = replaceId && !replaceId.startsWith("local-") ? replaceId : null;
    setMessages((ms) => [...ms.filter((m) => m.id !== replaceId), { id: localId, role: "user", content: message, slideIndex: null, attachments: sent }]);
    setTurn({ step: "start" });
    setTurnError(null);
    const startedAt = Date.now();
    setClock({ startedAt, heardAt: startedAt });
    const ctrl = new AbortController();
    abort.current = ctrl;
    let finished = false;
    let stored = false;
    let reply = "";
    let failure: Message | null = null;
    try {
      const res = await fetch(`/api/pages/${deck.id}/chat`, {
        method: "POST", headers: { "content-type": "application/json" }, signal: ctrl.signal,
        body: JSON.stringify({ message, attachments: sent.map((a) => a.id), retryOf }),
      });
      if (res.status === 409) {
        // someone took the page first; nothing was stored, so the sentence goes back into the composer
        setMessages(before);
        setText(message);
        setAttachments(sent.map((a) => ({ key: a.id, name: a.name, id: a.id, status: "ready" })));
        void refreshLock();
        return;
      }
      if (!res.ok || !res.body) throw new UserError(res.status === 403 ? msg("turn.forbidden") : msg("turn.request", { status: res.status }));
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const parsed = parseSse(buf + value);
        buf = parsed.rest;
        if (parsed.events.length) setClock({ startedAt, heardAt: Date.now() });
        for (const ev of parsed.events) {
          const payload = JSON.parse(ev.data);
          if (ev.event === "turn") {
            stored = true;
            setMessages((ms) => ms.map((m) => (m.id === localId ? { ...m, id: payload.messageId } : m)));
            setTurn({ step: "thinking" });
          } else if (ev.event === "pause") setTurn({ step: payload.pause ?? "thinking" });
          else if (ev.event === "progress") setTurn({ step: "writing", chars: payload.chars });
          else if (ev.event === "drawing") setTurn({ step: "drawing", done: payload.done, total: payload.total });
          else if (ev.event === "saving") setTurn({ step: "saving" });
          else if (ev.event === "reply") reply = payload.text;
          else if (ev.event === "error") { failure = readMessage(payload.message); ctrl.abort(); throw new UserError(failure); }
          else if (ev.event === "done") {
            finished = true;
            setVersionId(payload.versionId);
            setMessages((ms) => [...ms, { id: `local-${Date.now()}-a`, role: "assistant", content: reply, slideIndex: null, attachments: [], notices: payload.notices }]);
            router.refresh(); // version list and link status
          }
        }
      }
      if (!finished) throw new UserError(msg("turn.connection"));
    } catch (e) {
      // an abort we started on a model error still reports that error; an abort on unmount reports nothing
      if (failure) setTurnError(failure);
      // the connection broke, not the turn: it goes on, or has ended, on the server, so wait for it like after a reload
      else if (stored && !ctrl.signal.aborted) setLock({ state: "mine", elapsedMs: Date.now() - startedAt, versionId });
      else if (!ctrl.signal.aborted) setTurnError(e instanceof UserError ? e.said : msg("turn.connection"));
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
    const first = firstTurn.current;
    if (!first || props.messages.length > 0) return;
    const timer = setTimeout(() => { firstTurn.current = null; void sendRef.current(first.message, first.attachments); }, 0);
    return () => clearTimeout(timer);
  }, [deck.id, props.messages.length, setAttachments]);

  const hasContent = versionId !== null;
  // another person's turn, or this person's in another tab: the composer waits until the lock is free
  const heldBy = generating ? null : heldText(t, lock);

  const sendComposer = () => {
    // files alone are a request too: the sentence nobody typed is filled in
    const message = text.trim() || (ready.length ? t(hasContent ? "用上这些文件，更新这个页面" : "根据这些文件做一个页面") : "");
    if (!canEdit || generating || heldBy || uploading || !message) return;
    void send(message, ready);
    setText("");
    setAttachments([]);
  };

  const remove = async () => {
    if (!window.confirm(t("删除后无法恢复，对外链接也会失效。确定删除这个页面？"))) return;
    try {
      const r = await deletePage(deck.id); // redirects on success
      if (!r.ok) window.alert(sentence(lang, r.error));
    } catch (e) {
      if (e && typeof e === "object" && "digest" in e) throw e; // the success redirect
      window.alert(t("删除失败，请重试"));
    }
  };

  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<Message | null>(null);
  const restore = async (version: number) => {
    const target = props.versions.find((v) => v.version === version);
    if (!target || restoring) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      const r = await restorePageVersion(deck.id, target.id);
      if (!r.ok) { setRestoreError(r.error); return; }
      setVersionId(r.value.versionId);
      setDialog(null);
      router.refresh();
    } catch {
      setRestoreError(msg("version.restore"));
    } finally {
      setRestoring(false);
    }
  };

  const kind = STUDIO_KINDS.page;
  const label = (key: string) => t(kind.more.find((m) => m.key === key)?.label ?? key);
  const moreItems = [
    { key: "share", label: t("分享"), narrow: true, onSelect: () => setDialog("share") },
    { key: "versions", label: label("versions"), onSelect: () => setDialog("versions") },
    { key: "info", label: label("info"), onSelect: () => setDialog("info") },
    ...(canManage ? [{ key: "delete", label: label("delete"), danger: true, onSelect: () => void remove() }] : []),
  ];

  const actions = (
    <>
      <MoreMenu items={moreItems} />
      <ShareDialog deckId={deck.id} access={access} open={dialog === "share"} onOpenChange={(o) => setDialog(o ? "share" : null)} />
      {canEdit && (
        <button type="button" disabled={!hasContent || generating || heldBy !== null} aria-label={t(kind.primary)} className="btn-primary h-9 gap-1.5 px-3" onClick={() => setDialog("publish")}>
          <Send size={16} /><span className="hidden sm:inline">{t(kind.primary)}</span>
        </button>
      )}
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

  const timeline = markFailedTurns(messages);
  const last = timeline.at(-1);
  // a turn followed from here says it first; after a reload, or on another device, the server's record does
  const shownError = turnError ?? props.lastError;
  const retry = (m: StudioMessage) => void send(m.content, m.attachments.filter((a) => a.name), m.id);
  const status: TurnProgress | null = turn ? { ...turnStep(turn), startedAt: clock.startedAt, slowAt: turn.step === "queued" ? Infinity : clock.heardAt + SLOW_STEP_MS }
    : heldBy !== null ? { title: heldBy, detail: t("写好后会自动显示在这里"), startedAt: lock.startedAt, slowAt: (lock.startedAt ?? Infinity) + SLOW_TURN_MS } : null;
  function turnStep(phase: TurnPhase): TurnStep {
    switch (phase.step) {
      case "start": return { title: t("开始干活"), detail: t("收到，正在叫醒 AI") };
      case "thinking": return hasContent
        ? { title: t("正在想怎么改"), detail: t("读你的要求和现在的页面") }
        : { title: t("正在构思页面"), detail: t("读你的要求和材料") };
      case "writing": return { title: t("正在写页面"), detail: phase.chars ? t("已写 {n} 字", { n: phase.chars.toLocaleString() }) : undefined };
      case "drawing": return { title: t("正在画图"), detail: t("已画好 {n} 张，共 {m} 张", { n: phase.done, m: phase.total }) };
      case "saving": return { title: t("正在保存"), detail: t("存成新版本") };
      case "queued": case "asked-again": return pauseStep(phase.step, t("AI 刚才没有回应，这次从头写"), t);
    }
  }

  const panels = [
    {
      key: "ai" as const, label: t(kind.panels[0].label),
      body: <ReportChat canEdit={canEdit} messages={timeline} status={status} turnError={shownError}
        hint={t(canEdit ? "说一句要做什么页面，比如「做一个新品发布活动页，蓝色调」。可以拖入文件和图片。" : "这个页面你只能查看。")}
        onRetry={retry} />,
    },
    ...(props.slots ? [
      { key: "analytics" as const, label: t(kind.panels[1].label), body: props.slots.analytics },
      { key: "answers" as const, label: t(kind.panels[2].label), body: props.slots.answers },
    ] : []),
  ];

  const chips = <AttachmentChips attachments={attachments} onRemove={(key) => setAttachments((xs) => xs.filter((x) => x.key !== key))} />;
  const composer = (
    <div className={`rounded-[28px] ${dragging ? "bg-surface" : ""}`}
      onDragOver={(e) => { if (!canEdit || heldBy) return; e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { if (!canEdit || heldBy) return; e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); }}>
      <PanelComposer value={text} onChange={setText} onSubmit={sendComposer} disabled={!canEdit || heldBy !== null} busy={generating || uploading}
        placeholder={t(hasContent ? "说一句话让 AI 改，或拖入文件…" : "描述你要的页面，可以拖入文件或图片…")}
        selectedLabel={heldBy} onFiles={(f) => void upload(f)} attachments={chips} sendEmpty={attachments.some((a) => a.status === "ready")} />
    </div>
  );

  const canvas = hasContent ? (
    <>
    {status && <CanvasTurn turn={status} />}
    {canEdit && !generating && !heldBy && last?.failed && <div className="note mx-4 mt-3 shrink-0 bg-background"><UnfinishedTurn kept last={last} error={shownError} onRetry={retry} /></div>}
    <div className="relative flex min-h-0 flex-1 p-4">
      <iframe src={`/api/decks/${deck.id}/preview?v=${versionId}`} title={deck.title} className="size-full rounded-2xl border border-line bg-background" />
      {props.watermark && <div aria-hidden="true" data-watermark className="pointer-events-none absolute inset-4" style={{ backgroundImage: watermarkBackground(props.watermark.name, props.watermark.date) }} />}
    </div>
    </>
  ) : (
    <EmptyCanvas status={status} last={last} error={shownError} canEdit={canEdit} onRetry={retry} />
  );

  return (
    <>
      <StudioShell
        back={{ href: "/home", label: t("工程") }}
        title={deck.title}
        subtitle={deck.department || undefined}
        actions={actions}
        assets={assets || undefined}
        canvas={canvas}
        panels={panels}
        panel={panel}
        onPanel={setPanel}
        composer={canEdit ? composer : undefined}
      />

      <Dialog open={dialog === "publish"} onClose={() => setDialog(null)} title={t(kind.primary)}>
        {refused && <p className="note-warn mx-5 mt-4">{sentence(lang, refused)}</p>}
        {props.slots?.publish}
      </Dialog>

      <Dialog open={dialog === "versions"} onClose={() => setDialog(null)} title={label("versions")}>
        {restoreError && <p className="note-warn mx-5 mt-4">{sentence(lang, restoreError)}</p>}
        <VersionList versions={props.versions} restore={canEdit ? (v) => void restore(v) : undefined} busy={restoring || generating || heldBy !== null} />
      </Dialog>

      <Dialog open={dialog === "info"} onClose={() => setDialog(null)} title={label("info")}>
        <PageInfo key={`${deck.title}|${deck.departmentId}`} deck={deck} canEdit={canEdit} canManage={canManage} onSaved={() => setDialog(null)} />
      </Dialog>
    </>
  );
}

type Options = Awaited<ReturnType<typeof reportOptions>>;

/** A page's name and the department space it is filed under; only someone who manages the page may move it. */
function PageInfo({ deck, canEdit, canManage, onSaved }: {
  deck: PageStudioProps["deck"]; canEdit: boolean; canManage: boolean; onSaved: () => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [title, setTitle] = useState(deck.title);
  const [deptId, setDeptId] = useState(deck.departmentId ?? "");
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
    const rows: [string, string][] = [["标题", deck.title], ["部门", deck.department], ["负责人", deck.owner]];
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

  const changed = title.trim() !== deck.title || deptId !== (deck.departmentId ?? "");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !changed || busy) return;
    setBusy(true);
    setError(null);
    const r = await updatePageInfo(deck.id, { title, departmentId: deptId || null }).catch(() => ({ ok: false as const, error: msg("project.info") }));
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
      <label className="block text-sm font-semibold">
        {t("部门（可不选）")}
        <select value={deptId} disabled={busy || !canManage || options === null} className="input mt-1 block" onChange={(e) => setDeptId(e.target.value)}>
          <option value="">{t("不归入部门")}</option>
          {/* until the list loads, the current department is the only one known */}
          {options === null && deck.departmentId && <option value={deck.departmentId}>{deck.department}</option>}
          {(options?.departments ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>
      <p className="text-sm text-muted">{t("负责人")} · {deck.owner || "—"}</p>
      {error && <p className="note-warn">{sentence(lang, error)}</p>}
      <div className="flex justify-end">
        <button type="submit" className="btn-primary" disabled={!title.trim() || !changed || busy}>{t(busy ? "保存中…" : "保存")}</button>
      </div>
    </form>
  );
}
