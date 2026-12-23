"use client";
import { CopyButton } from "@/components/client";
import { useLang, useT } from "@/components/i18n";
import { sentence } from "@/lib/i18n/errors";
import { conflictText } from "@/lib/slides/merge-draft";
import type { useDraft } from "./use-draft";

const NOTE = "note-warn flex flex-wrap items-center gap-x-3 gap-y-2";

/** What keeps the text typed in the studio from being saved, and what to do about it. For the states failed, busy and conflict. */
export function SaveNotes({ draft, blocked }: {
  draft: ReturnType<typeof useDraft>;
  /** Something that needs the text saved was asked for and has not been done. */
  blocked: { again: () => void } | null;
}) {
  const t = useT();
  const { lang } = useLang();
  const why = draft.error && <span className="basis-full">{sentence(lang, draft.error)}</span>;
  if (draft.state === "conflict" && draft.conflict) {
    const { slides } = draft.conflict;
    return (
      <div role="alert" className={NOTE}>
        <p className="basis-full">
          {slides
            ? t("这份幻灯片已经在别处改过，第 {pages} 页两边都改了。你的修改还没有保存，要留哪一份？", { pages: slides.map((i) => i + 1).join(lang === "zh" ? "、" : ", ") })
            : t("这份幻灯片已经在别处改过，两边的页数或结构不一样，没法自动合在一起。你的修改还没有保存，要留哪一份？")}
        </p>
        <button type="button" disabled={draft.deciding} className="btn-ghost h-8 px-3" onClick={() => void draft.decide("mine")}>{t("用我的")}</button>
        <button type="button" disabled={draft.deciding} className="btn-ghost h-8 px-3" onClick={() => void draft.decide("theirs")}>{t("用最新的")}</button>
        <CopyButton text={conflictText(draft.markdown, draft.conflict)} label="复制我的文字" className="btn-ghost h-8 px-3" />
        <p className="basis-full text-xs text-muted">{t("没用上的那一份会存进「更多 → 版本」，以后还能找回来。")}</p>
        {why}
      </div>
    );
  }
  if (draft.state === "busy") return <p role="status" className="note bg-background">{t("AI 正在写。你刚才的修改还没有保存，先留在这里，等 AI 写完再保存。")}</p>;
  if (blocked) return (
    <p role="alert" className={NOTE}>
      {t("刚才的修改还没有存上，所以这一步先停下了，免得漏掉它们。")}
      <button type="button" className="btn-ghost h-8 px-3" onClick={blocked.again}>{t("重新保存并继续")}</button>
      {why}
    </p>
  );
  return (
    <p role="alert" className={NOTE}>
      {t("刚才的修改没有存上，还留在这个页面里。")}
      <button type="button" className="btn-ghost h-8 px-3" onClick={() => void draft.save()}>{t("重试")}</button>
      {why}
    </p>
  );
}
