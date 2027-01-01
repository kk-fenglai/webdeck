"use client";
import { useEffect, useRef } from "react";
import { useLang, useT } from "@/components/i18n";
import type { StudioMessage } from "@/components/slides-studio";
import { TurnStatus, type TurnProgress } from "@/components/turn-status";
import { sentence, type Message } from "@/lib/i18n/errors";
import { receiptText } from "@/lib/receipt";

/** A studio's AI panel: the conversation with the turn in flight; the input is the studio's PanelComposer. */
export function ReportChat({ canEdit, messages, status, stopped = false, stopFailed = false, hint, turnError, onRetry }: {
  canEdit: boolean;
  messages: (StudioMessage & { failed: boolean })[];
  /** What the turn in flight is doing; null when no turn runs. */
  status: TurnProgress | null;
  /** Shown briefly as a non-error note when the user stopped the previous turn. */
  stopped?: boolean;
  /** Shown beside the running status when a stop request failed (offline/500) so the user can retry. */
  stopFailed?: boolean;
  /** Shown while there are no messages yet. */
  hint: string;
  /** Why the last message was not answered; the studio says beside its box that the balance is too low. */
  turnError: Message | null;
  onRetry: (m: StudioMessage) => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length, status?.title, turnError, stopped, stopFailed]);

  const busy = status !== null;
  return (
    <section className="flex flex-col gap-3 px-4 pb-4 pt-1 text-sm leading-5" aria-label={t("对话")}>
      {messages.length === 0 && !busy && (
        <p className="text-muted">{hint}</p>
      )}
      {messages.map((m, i) => (m.role === "user" ? (
        <div key={m.id} className="max-w-[85%] self-end">
          <div className="rounded-[18px] bg-surface px-3 py-2">
            {m.slideIndex !== null && <div className="text-xs text-muted">{t("第 {n} 页", { n: m.slideIndex + 1 })}</div>}
            <div className="whitespace-pre-wrap">{m.content}</div>
            {m.attachments.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1 text-xs">
                {m.attachments.map((a) => <span key={a.id} className="rounded-full bg-background px-2 py-0.5">{a.name || t("文件已移除")}</span>)}
              </div>
            )}
          </div>
          {m.failed && !(busy && i === messages.length - 1) && (
            <div className="mt-1 text-right text-xs text-muted">
              {i === messages.length - 1 && turnError && turnError.code !== "balance.low" ? `${sentence(lang, turnError)} · ` : ""}{t("未完成，")}
              <button type="button" className="rounded-full font-semibold text-text underline disabled:cursor-not-allowed disabled:opacity-45" disabled={!canEdit || busy}
                onClick={() => onRetry(m)}>{t("重试")}</button>
            </div>
          )}
        </div>
      ) : (
        <div key={m.id}>
          <div className="whitespace-pre-wrap">{m.content || t("已完成。")}</div>
          {m.notices && m.notices.length > 0 && (
            <ul className="mt-1 text-xs text-muted">
              {m.notices.map((n, k) => <li key={k}>· {n}</li>)}
            </ul>
          )}
          {m.receipt && <p className="mt-1 text-xs text-muted">{receiptText(m.receipt, lang)}</p>}
        </div>
      )))}
      {status ? (
        <>
          <TurnStatus turn={status} />
          {stopFailed && <p role="alert" className="text-xs text-muted">{t("未能停止")}</p>}
        </>
      ) : stopFailed ? (
        <p role="alert" className="text-xs text-muted">{t("未能停止")}</p>
      ) : stopped && (
        <p role="status" className="text-xs text-muted">{t("已停止")}</p>
      )}
      <div ref={end} />
    </section>
  );
}
