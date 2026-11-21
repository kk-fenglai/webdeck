"use client";
import { useEffect, useRef } from "react";
import { useT } from "@/components/i18n";
import type { StudioMessage, Turn } from "@/components/report-studio";

/** The studio's AI panel: the conversation with the turn in flight; the input is the studio's PanelComposer. */
export function ReportChat({ canEdit, messages, turn, turnError, onRetry }: {
  canEdit: boolean;
  messages: (StudioMessage & { failed: boolean })[];
  turn: Turn | null;
  turnError: string | null;
  onRetry: (m: StudioMessage) => void;
}) {
  const t = useT();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length, turn?.slides.length, turn?.reply, turnError]);

  const busy = turn !== null;
  return (
    <section className="flex flex-col gap-3 px-4 pb-4 pt-1 text-sm leading-5" aria-label={t("对话")}>
      {messages.length === 0 && !busy && (
        <p className="text-muted">{t(canEdit ? "把 Word、Excel、PDF 拖到下面，说一句要做什么，比如「明天给老板做 Q3 汇报」。" : "这份汇报你只能查看。")}</p>
      )}
      {messages.map((m, i) => (m.role === "user" ? (
        <div key={m.id} className="max-w-[85%] self-end">
          <div className="rounded-[18px] bg-surface px-3 py-2">
            {m.slideIndex !== null && <div className="text-xs text-muted">{t("第 {n} 页", { n: m.slideIndex + 1 })}</div>}
            <div className="whitespace-pre-wrap">{m.content}</div>
            {m.attachments.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1 text-xs">
                {m.attachments.map((a) => <span key={a.id} className="rounded-full bg-background px-2 py-0.5">{a.name || t("文件已删除")}</span>)}
              </div>
            )}
          </div>
          {m.failed && !(busy && i === messages.length - 1) && (
            <div className="mt-1 text-right text-xs text-muted">
              {i === messages.length - 1 && turnError ? `${turnError} · ` : ""}{t("未完成，")}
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
        </div>
      )))}
      {busy && (
        <div className="text-muted">
          {turn.reply || (turn.slides.length ? t("已写好 {n} 页…", { n: turn.slides.length }) : t("正在读材料…"))}
        </div>
      )}
      <div ref={end} />
    </section>
  );
}
