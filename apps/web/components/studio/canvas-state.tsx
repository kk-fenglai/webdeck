"use client";
import { useT } from "@/components/i18n";
import type { StudioMessage } from "@/components/slides-studio";

type LastMessage = StudioMessage & { failed: boolean };

/** Says in the main view that the last turn wrote nothing, with a retry: the chat that says it too is a closed drawer on a phone. */
export function UnfinishedTurn({ last, error, onRetry }: { last: LastMessage; error: string | null; onRetry: (m: StudioMessage) => void }) {
  const t = useT();
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
      <span className="min-w-0">{t("上次没有写完")}{error ? ` · ${error}` : ""}</span>
      <button type="button" className="btn-ghost h-8 px-3" onClick={() => onRetry(last)}>{t("重试")}</button>
    </div>
  );
}

/** What the main view shows while the page has no content: the step in progress, how the last turn ended, or how to start. */
export function EmptyCanvas({ status, last, error, canEdit, onRetry }: {
  status: string | null;
  last: LastMessage | undefined;
  error: string | null;
  canEdit: boolean;
  onRetry: (m: StudioMessage) => void;
}) {
  const t = useT();
  return (
    <div className="m-auto max-w-[520px] px-6 text-center text-base text-muted">
      {status ?? (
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
