"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Send } from "lucide-react";
import { ContentFrame } from "@/components/content-frame";
import { useLang, useT } from "@/components/i18n";
import { ReportChat } from "@/components/report-chat";
import { SLOW_STEP_MS, SLOW_TURN_MS, type TurnProgress, type TurnStep } from "@/components/turn-status";
import { PageInfo } from "@/components/slides-info";
import { VersionList } from "@/components/slides-menus";
import type { VersionRow } from "@/lib/slides/version-list";
import type { StudioMessage } from "@/components/slides-studio";
import { ShareDialog, type ReportAccess } from "@/components/share-dialog";
import { AttachmentChips, sourceList, useSources } from "@/components/studio/sources";
import { AskInternal, InternalNotes, useInternalColumns } from "@/components/studio/internal-columns";
import { useFirstTurn } from "@/components/studio/use-first-turn";
import { LeftFiles, useRequest } from "@/components/studio/use-request";
import { useStudioAddress } from "@/components/studio/use-studio-address";
import { QueuedBar, useQueuedMessage, type QueuedSendResult } from "@/components/studio/use-queued-message";
import { mergeAttachments, useTurnStop } from "@/components/studio/use-turn-stop";
import type { InternalColumns } from "@/lib/slides/internal-choice";
import { deleteProject } from "@/components/studio/delete-project";
import { Dialog } from "@/components/studio/dialog";
import { MoneyNote } from "@/components/money-note";
import { SiteProblem } from "@/components/studio/site-problem";
import { CanvasTurn, EmptyCanvas, UnfinishedTurn } from "@/components/studio/canvas-state";
import { heldText, useLock } from "@/components/studio/use-lock";
import { MoreMenu } from "@/components/studio/more-menu";
import { PanelComposer } from "@/components/studio/panel-composer";
import { StudioShell } from "@/components/studio/studio-shell";
import type { LockView } from "@/lib/pages/lock";
import type { Money } from "@/lib/receipt";
import { can } from "@/lib/slides/permissions-core";
import { UserError } from "@/lib/errors";
import { markFailedTurns, parseSse } from "@/lib/slides/studio";
import { watermarkBackground } from "@/lib/slides/sharing";
import { STUDIO_KINDS, type PanelKey } from "@/lib/studio-kinds";
import { deletePage, restorePageVersion } from "@/app/(admin)/pages/actions";
import { earlierVersions } from "@/app/(admin)/slides/actions";
import { msg, readMessage, sentence, type Message } from "@/lib/i18n/errors";

/** Where this studio's own turn is, in the order the server reports it. */
type TurnPhase =
  | { step: "start" } | { step: "thinking" } | { step: "writing"; chars: number }
  | { step: "drawing"; done: number; total: number } | { step: "saving" };

type PageStudioProps = {
  deck: { id: string; space: string; title: string; departmentId: string | null; department: string; owner: string };
  messages: StudioMessage[];
  /** fileId → name for files linked to the page. */
  files: Record<string, string>;
  /** fileId → the columns of an attached spreadsheet that look internal; empty for a viewer. */
  internal: Record<string, InternalColumns>;
  me: string;
  access: ReportAccess;
  watermark: { name: string; date: string } | null;
  /** Newest first. */
  versions: VersionRow[];
  /** The version the link opens now; null when there is no link or it is closed. */
  liveVersion: number | null;
  published: { url: string; version: number } | null;
  /** What the person may be told about their balance; null while nothing is charged, and for a viewer. */
  money: Money | null;
  /** Who edits the page as the page loaded, and its current version. */
  lock: LockView;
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
  const { dialog, setDialog, refused, panel: askedPanel } = useStudioAddress("page");
  const [panel, setPanel] = useState<PanelKey>(askedPanel);
  const [messages, setMessages] = useState(props.messages);
  const [turn, setTurn] = useState<TurnPhase | null>(null);
  /** When the turn in flight started and last sent something. */
  const [clock, setClock] = useState({ startedAt: 0, heardAt: 0 });
  const [turnError, setTurnError] = useState<Message | null>(null);
  const [versionId, setVersionId] = useState(props.lock.versionId);
  const [dragging, setDragging] = useState(false);
  const internal = useInternalColumns(deck.id, props.internal);
  const sources = useSources({ deckId: deck.id, space: deck.space, initial: props.files, internal });
  const { files, attachments, setAttachments, upload, uploading, ready } = sources;
  const abort = useRef<AbortController | null>(null);
  const unmounted = useRef(false);
  const runningMeta = useRef<{ messageId: string | null; token: string | null }>({ messageId: null, token: null });
  const box = useRef<HTMLTextAreaElement>(null);
  const generating = turn !== null;
  const request = useRequest({ deckId: deck.id, userId: props.me, canEdit, messages, sources });

  // The server's messages replace ours whenever it sends new ones (after a turn, or a colleague's turn), but not mid-turn.
  const [serverMessages, setServerMessages] = useState(props.messages);
  if (props.messages !== serverMessages && !generating) {
    setServerMessages(props.messages);
    setMessages(props.messages);
  }

  const [stopping, setStopping] = useState(false);

  const { lock, setLock, refreshLock } = useLock({
    deckId: deck.id, initial: props.lock, ownTurn: generating || stopping,
    onRead: (next, before) => {
      const versionChanged = next.versionId !== versionId;
      if (versionChanged) setVersionId(next.versionId);
      if (versionChanged || (next.state === "free" && before.state !== "free")) router.refresh();
    },
  });

  const onStopRef = useRef<() => void>(() => {});
  const turnStop = useTurnStop({
    kind: "page",
    deckId: deck.id,
    userId: props.me,
    canEdit,
    stopping,
    setStopping,
    messages,
    files,
    lock,
    setLock,
    versionId,
    getChangedAt: () => lock.changedAt ?? "",
    onNewVersion: (next) => setVersionId(next),
    setTurnNull: () => setTurn(null),
    setTurnErrorNull: () => setTurnError(null),
    setMessages,
    restoreText: (text) => request.back(text),
    restoreAttachments: (restored) => setAttachments((now) => mergeAttachments(now, restored)),
    chatAbort: abort,
    refresh: () => router.refresh(),
    onStopped: () => onStopRef.current(),
  });
  const { stoppedNotice, stopFailed, stopTurn } = turnStop;

  useEffect(() => () => { unmounted.current = true; abort.current?.abort(); }, []);

  const queue = useQueuedMessage({
    deckId: deck.id,
    userId: props.me,
    canEdit,
    ownStreaming: generating,
    lock,
    messages,
    fire: (item) => send(item.message, item.attachments, undefined, item.id),
    onConfirmedArrived: () => { void refreshLock(); router.refresh(); },
  });
  onStopRef.current = queue.onTurnFailedOrStopped;

  async function send(message: string, sent: { id: string; name: string }[], replaceId?: string, queuedId?: string): Promise<QueuedSendResult> {
    const before = messages;
    const localId = `local-${Date.now()}`;
    // a failed message the server stored is replaced there too, so it does not come back after a reload
    const retryOf = replaceId && !replaceId.startsWith("local-") ? replaceId : null;
    if (!retryOf && !queuedId) request.sending(message, sent);
    setMessages((ms) => [...ms.filter((m) => m.id !== replaceId), { id: localId, role: "user", content: message, slideIndex: null, attachments: sent }]);
    setTurn({ step: "start" });
    setTurnError(null);
    runningMeta.current = { messageId: null, token: null };
    const entry = turnStop.beginTurn({ message, attachments: sent, before });
    const startedAt = Date.now();
    setClock({ startedAt, heardAt: startedAt });
    const ctrl = new AbortController();
    abort.current = ctrl;
    let finished = false;
    let stored = false;
    let reply = "";
    let failure: Message | null = null;
    let outcome: "succeeded" | "failed" | "stopped" | "disconnected" | "rejected" = "failed";
    try {
      const res = await fetch(`/api/pages/${deck.id}/chat`, {
        method: "POST", headers: { "content-type": "application/json" }, signal: ctrl.signal,
        body: JSON.stringify({ message, attachments: sent.map((a) => a.id), retryOf }),
      });
      if (res.status === 409) {
        // someone took the page first; nothing was stored, so the sentence goes back into the composer
        const { error, gone = [] } = await res.json().catch(() => ({})) as { error?: unknown; gone?: string[] };
        const why = readMessage(error);
        if (gone.length) sources.gone(gone, why);
        void refreshLock();
        outcome = queuedId ? "rejected" : "failed";
        if (turnStop.onChatRejected(entry)) return { accepted: false, reason: why };
        setMessages(before);
        if (queuedId) return { accepted: false, reason: why, superseded: queue.isSuperseded(queuedId) };
        request.back(message);
        setAttachments((now) => mergeAttachments(now, sent));
        return { accepted: false, reason: why };
      }
      if (!res.ok || !res.body) {
        const why = res.status === 403 ? msg("turn.forbidden") : msg("turn.request", { status: res.status });
        outcome = queuedId ? "rejected" : "failed";
        if (turnStop.onChatRejected(entry)) return { accepted: false, reason: why };
        if (queuedId) {
          setMessages(before);
          return { accepted: false, reason: why, superseded: queue.isSuperseded(queuedId) };
        }
        throw new UserError(why);
      }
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
            if (queuedId) queue.acceptNow(queuedId);
            else request.arrived(message);
            const msgId = typeof payload.messageId === "string" ? payload.messageId : null;
            const tok = typeof payload.token === "string" ? payload.token : null;
            runningMeta.current = { messageId: msgId, token: tok };
            queue.attachTurnInfo(msgId, tok);
            setMessages((ms) => ms.map((m) => (m.id === localId ? { ...m, id: payload.messageId } : m)));
            setTurn({ step: "thinking" });
            if (tok) turnStop.onTurnToken(entry, tok, msgId ?? undefined);
          } else if (ev.event === "progress") setTurn({ step: "writing", chars: payload.chars });
          else if (ev.event === "drawing") setTurn({ step: "drawing", done: payload.done, total: payload.total });
          else if (ev.event === "saving") setTurn({ step: "saving" });
          else if (ev.event === "reply") reply = payload.text;
          else if (ev.event === "stopped") {
            finished = true;
            outcome = "stopped";
            turnStop.onServerStopped(entry);
          } else if (ev.event === "error") {
            outcome = "failed";
            turnStop.onTurnTerminal();
            failure = readMessage(payload.message);
            ctrl.abort();
            throw new UserError(failure);
          } else if (ev.event === "answered") {
            finished = true;
            outcome = "succeeded";
            turnStop.onTurnTerminal();
            setMessages((ms) => [...ms, { id: `local-${Date.now()}-a`, role: "assistant", content: reply, slideIndex: null, attachments: [] }]);
          } else if (ev.event === "done") {
            finished = true;
            outcome = "succeeded";
            turnStop.onTurnTerminal();
            setVersionId(payload.versionId);
            setMessages((ms) => [...ms, { id: `local-${Date.now()}-a`, role: "assistant", content: reply, slideIndex: null, attachments: [], notices: payload.notices, receipt: payload.receipt ?? undefined }]);
            router.refresh(); // version list and link status
          }
        }
      }
      if (!finished) throw new UserError(msg("turn.connection"));
      return { accepted: stored };
    } catch (e) {
      if (!turnStop.isActive(entry)) return { accepted: stored };
      // an abort we started on a model error still reports that error; an abort on unmount reports nothing
      if (failure) {
        setTurnError(failure);
        if (failure.code === "balance.low") router.refresh(); // the balance shown is from before
        return { accepted: stored, reason: failure };
      }
      // If user clicked Stop before token arrived and POST /chat dropped, probe GET /lock instead of guessing.
      else if (!ctrl.signal.aborted && turnStop.onChatConnectionLost(entry)) {
        outcome = "disconnected";
        return { accepted: stored };
      }
      // the connection broke, not the turn: it goes on, or has ended, on the server, so wait for it like after a reload
      else if (stored && !ctrl.signal.aborted) {
        outcome = "disconnected";
        setLock({ state: "mine", elapsedMs: Date.now() - startedAt, ...(entry.token ? { token: entry.token } : {}), versionId });
        return { accepted: true };
      }
      else if (!ctrl.signal.aborted) {
        const why = e instanceof UserError ? e.said : msg("turn.connection");
        if (queuedId) {
          outcome = "rejected";
          setMessages(before);
          return { accepted: false, reason: why, uncertain: true, superseded: queue.isSuperseded(queuedId) };
        }
        setTurnError(why);
        return { accepted: false, reason: why };
      }
      return { accepted: stored };
    } finally {
      runningMeta.current = { messageId: null, token: null };
      turnStop.finishTurn(entry);
      if (!unmounted.current && outcome !== "rejected" && outcome !== "disconnected") {
        if (outcome === "succeeded") queue.onTurnSucceeded();
        else queue.onTurnFailedOrStopped();
      }
    }
  }

  const canStop = canEdit && (generating || lock.state === "mine");

  // The composer on /home leaves its sentence and files for the first turn.
  const { asking, start } = useFirstTurn({
    deckId: deck.id, userId: props.me, begun: props.messages.length > 0, internal, still: sources.still, onLost: setAttachments,
    send: (first) => void send(first.message, first.attachments),
  });

  const hasContent = versionId !== null;
  // another person's turn, or this person's in another tab: the composer waits until the lock is free
  const heldBy = generating ? null : heldText(t, lock);

  const sendComposer = () => {
    // files alone are a request too: the sentence nobody typed is filled in
    const message = request.text.trim() || (ready.length ? t(hasContent ? "用上这些文件，更新这个页面" : "根据这些文件做一个页面") : "");
    if (!canEdit || stopping || uploading || !message) return;
    if (generating || heldBy !== null) {
      const waitForMessageId = runningMeta.current.messageId
        ?? (lock.state === "mine" ? lock.messageId ?? messages.findLast((m) => m.role === "user" && !m.id.startsWith("local-"))?.id ?? null : null);
      const waitForToken = runningMeta.current.token ?? (lock.state === "mine" ? lock.token ?? null : null);
      if (!queue.enqueue({ message, attachments: ready, slideIndex: null, waitForMessageId, waitForToken, lockState: lock.state, ownTurn: generating })) return;
      request.setText("");
      sources.sent();
      return;
    }
    void send(message, ready);
    request.setText("");
    sources.sent();
  };

  const putBackQueued = () => {
    const item = queue.queued;
    if (!item) return;
    queue.remove();
    request.back(item.message);
    const kept = sources.still(item.attachments);
    if (kept.length) setAttachments((now) => mergeAttachments(now, kept));
  };

  const remove = () => deleteProject({ t, lang, question: t("删除后无法恢复，对外链接也会失效。确定删除这个页面？"), run: () => deletePage(deck.id) });

  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<Message | null>(null);
  const restore = async (target: VersionRow) => {
    if (restoring) return;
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

  const notNow = !hasContent ? t("还没有内容。") : generating ? t("AI 正在写") : heldBy;

  const actions = (
    <>
      <MoreMenu items={moreItems} />
      <ShareDialog deckId={deck.id} access={access} link={{ url: props.published?.url ?? null, expired: !!props.published && props.liveVersion === null, notNow, onPublish: () => setDialog("publish") }}
        open={dialog === "share"} onOpenChange={(o) => setDialog(o ? "share" : null)} />
      {canEdit && (
        <button type="button" disabled={notNow !== null} title={hasContent ? undefined : t("还没有内容。")} aria-label={t(kind.primary)} className="btn-primary h-9 gap-1.5 px-3" onClick={() => setDialog("publish")}>
          <Send size={16} /><span className="hidden sm:inline">{t(kind.primary)}</span>
        </button>
      )}
    </>
  );

  const assets = sourceList({ sources, canEdit, writing: generating || heldBy !== null, of: "page" });

  const timeline = markFailedTurns(messages);
  const last = timeline.at(-1);
  // not kept with the message: after a reload the balance itself says whether it is still so
  const unfinished = turnError ?? props.money?.short ?? null;
  const retry = (m: StudioMessage) => void send(m.content, sources.still(m.attachments), m.id);
  const status: TurnProgress | null = turn ? { ...turnStep(turn), startedAt: clock.startedAt, slowAt: clock.heardAt + SLOW_STEP_MS }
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
    }
  }

  const panels = [
    {
      key: "ai" as const, label: t(kind.panels[0].label),
      body: <ReportChat canEdit={canEdit} messages={timeline} status={status} stopped={stoppedNotice} stopFailed={stopFailed} turnError={turnError}
        hint={t(canEdit ? "说一句要做什么页面，比如「做一个新品发布活动页，蓝色调」。可以拖入文件和图片。" : "这个页面你只能查看。")}
        onRetry={retry} />,
    },
    ...(props.slots ? [
      { key: "analytics" as const, label: t(kind.panels[1].label), body: props.slots.analytics },
      { key: "answers" as const, label: t(kind.panels[2].label), body: props.slots.answers },
    ] : []),
  ];

  const chips = <>
    <InternalNotes files={files} internal={internal} disabled={generating || heldBy !== null || asking !== null} />
    <LeftFiles request={request} />
    <AttachmentChips sources={sources} writing={generating || heldBy !== null} of="page" />
    <MoneyNote money={props.money} has={hasContent ? "page" : null} />
  </>;
  const composer = (
    <div className={`rounded-[28px] ${dragging ? "bg-surface" : ""}`}
      onDragOver={(e) => { if (!canEdit) return; e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { if (!canEdit) return; e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); }}>
      <PanelComposer value={request.text} onChange={request.setText} onSubmit={sendComposer} onStop={canStop ? () => void stopTurn() : undefined} stopping={stopping} disabled={!canEdit || asking !== null} busy={generating || heldBy !== null} canQueue uploading={uploading}
        placeholder={t(hasContent ? "说一句话让 AI 改，或拖入文件…" : "描述你要的页面，可以拖入文件或图片…")}
        selectedLabel={heldBy} onFiles={(f) => void upload(f)} attachments={chips} box={box} sendEmpty={attachments.some((a) => a.status === "ready")}
        queued={<QueuedBar item={queue.queued} fullNotice={queue.fullNotice} disabled={generating || heldBy !== null || stopping || uploading} onSend={queue.sendNow} onPutBack={putBackQueued} onRemove={queue.remove} />} />
    </div>
  );

  const canvas = hasContent ? (
    <>
    {status && <CanvasTurn turn={status} />}
    {canEdit && !generating && !heldBy && last?.failed && <div className="note mx-4 mt-3 shrink-0 bg-background"><UnfinishedTurn last={last} error={unfinished} onRetry={retry} /></div>}
    <div className="preview-box relative flex min-h-0 flex-1 p-4">
      <ContentFrame src={`/api/decks/${deck.id}/preview?v=${versionId}`} title={deck.title} className="size-full rounded-2xl border border-line bg-background" />
      {props.watermark && <div aria-hidden="true" data-watermark className="pointer-events-none absolute inset-4" style={{ backgroundImage: watermarkBackground(props.watermark.name, props.watermark.date) }} />}
    </div>
    </>
  ) : (
    asking && canEdit ? <AskInternal turn={asking} internal={internal} onStart={(include) => void start(include)} />
      : <EmptyCanvas status={status} last={last} error={unfinished} canEdit={canEdit} onRetry={retry} />
  );

  return (
    <>
      <StudioShell
        back={{ href: "/home", label: t("工程") }}
        title={deck.title}
        subtitle={deck.department || undefined}
        actions={actions}
        assets={assets}
        canvas={canvas}
        panels={panels}
        panel={panel}
        onPanel={setPanel}
        composer={canEdit ? composer : undefined}
      />
      <SiteProblem error={turnError} box={box} />

      <Dialog open={dialog === "publish"} onClose={() => setDialog(null)} title={t(kind.primary)}>
        {refused && <p className="note-warn mx-5 mt-4">{sentence(lang, refused)}</p>}
        {props.slots?.publish}
      </Dialog>

      <Dialog open={dialog === "versions"} onClose={() => setDialog(null)} title={label("versions")}>
        {restoreError && <p className="note-warn mx-5 mt-4">{sentence(lang, restoreError)}</p>}
        <VersionList versions={props.versions} earlier={(before) => earlierVersions(deck.id, before)} current={props.versions[0]?.version ?? null} live={props.liveVersion} restore={canEdit ? (v) => void restore(v) : undefined} busy={restoring || generating || heldBy !== null} paid={props.money !== null} />
      </Dialog>

      <Dialog open={dialog === "info"} onClose={() => setDialog(null)} title={label("info")}>
        <PageInfo deck={deck} canEdit={canEdit} canManage={canManage} onSaved={() => setDialog(null)} />
      </Dialog>
    </>
  );
}
