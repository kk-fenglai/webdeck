"use client";
import { useLang, useT } from "@/components/i18n";
import type { StudioMessage } from "@/components/slides-studio";
import { TurnStatus, type TurnProgress } from "@/components/turn-status";
import { sentence, type Message } from "@/lib/i18n/errors";

type LastMessage = StudioMessage & { failed: boolean };

/** Says in the main view that the last turn wrote nothing, with a retry: the chat that says it too is a closed drawer on a phone. `kept`: over a page with content, which is as it was. */
export function UnfinishedTurn({ last, error, kept = false, onRetry }: { last: LastMessage; error: Message | null; kept?: boolean; onRetry: (m: StudioMessage) => void }) {
  const t = useT();
  const { lang } = useLang();
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
      <span className="min-w-0">{t(kept ? "上次没有写完，页面还是原来的内容" : "上次没有写完")}{error ? ` · ${sentence(lang, error)}` : ""}</span>
      <button type="button" className="btn-ghost h-8 px-3" onClick={() => onRetry(last)}>{t("重试")}</button>
    </div>
  );
}

/** Says in the main view that only the first slides are written and why, with the way to have the rest written. */
export function UnfinishedPage({ pages, error, onContinue }: { pages: number; error: Message | null; onContinue: () => void }) {
  const t = useT();
  const { lang } = useLang();
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
      <span className="min-w-0">{t("只写好了前 {n} 页，后面的还没有写", { n: pages })}{error?.code === "ai.partial" ? ` · ${sentence(lang, error.params.reason)}` : ""}</span>
      <button type="button" className="btn-ghost h-8 px-3" onClick={onContinue}>{t("继续写")}</button>
    </div>
  );
}

/** The turn in flight over a page that has content, on a phone only: a wide window shows the chat beside the page. */
export function CanvasTurn({ turn }: { turn: TurnProgress }) {
  return <div className="shrink-0 px-4 pt-3 lg:hidden"><div className="note bg-background"><TurnStatus turn={turn} /></div></div>;
}

/** What the main view shows while the page has no content: the step in progress, how the last turn ended, or how to start. */
export function EmptyCanvas({ status, last, error, canEdit, onRetry }: {
  status: TurnProgress | null;
  last: LastMessage | undefined;
  error: Message | null;
  canEdit: boolean;
  onRetry: (m: StudioMessage) => void;
}) {
  const t = useT();
  return (
    <div className="m-auto max-w-[520px] px-6 text-center text-base text-muted">
      {status ? (
        <>
          <span className="max-lg:hidden">{status.title}</span>
          <div className="text-left text-sm text-text lg:hidden"><TurnStatus turn={status} /></div>
        </>
      ) : (
        !canEdit ? t("还没有内容。")
          : last?.failed ? <UnfinishedTurn last={last} error={error} onRetry={onRetry} />
          : last ? <p className="whitespace-pre-wrap text-text">{last.content}</p>
          : <>
              <span className="max-lg:hidden">{t("还没有内容。在右边说一句话，或拖入文件。")}</span>
              <span className="lg:hidden">{t("还没有内容。点右上角的对话图标，说一句话或添加文件。")}</span>
            </>
      )}
    </div>
  );
}
