"use client";
import { useState } from "react";
import { useLang, useT } from "@/components/i18n";
import type { FirstTurn } from "@/lib/first-turn";
import { msg, sentence, type Message } from "@/lib/i18n/errors";
import { noAnswer, whyRefused } from "@/lib/no-answer";
import type { InternalColumns } from "@/lib/slides/internal-choice";

const listed = (names: string[], lang: string) => names.join(lang === "zh" ? "、" : ", ");

/** Which attached spreadsheets have columns that look internal, and whether the AI is given them. The server keeps the choice, for everyone who edits the project. */
export function useInternalColumns(deckId: string, initial: Record<string, InternalColumns>) {
  const [columns, setColumns] = useState(initial);
  const [server, setServer] = useState(initial);
  if (initial !== server) {
    setServer(initial);
    setColumns(initial);
  }
  const [error, setError] = useState<Message | null>(null);
  const [saving, setSaving] = useState(false);

  /** Resolves to whether the choice was saved for all of the files. */
  async function choose(fileIds: string[], include: boolean): Promise<boolean> {
    setSaving(true);
    setError(null);
    try {
      for (const fileId of fileIds) {
        const res = await fetch(`/api/slides/${deckId}/files`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ fileId, include }) });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) { setError(whyRefused(res.status, json.error, msg("source.choice"), "step.unknown")); return false; }
        if (json.internal) setColumns((x) => ({ ...x, [fileId]: json.internal }));
      }
      return true;
    } catch (e) {
      setError(noAnswer(e, "step.unknown"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const forget = (ids: string[]) => setColumns((x) => Object.fromEntries(Object.entries(x).filter(([id]) => !ids.includes(id))));
  return { columns, choose, error, saving, forget, learn: (fileId: string, internal: InternalColumns | null | undefined) => { if (internal) setColumns((x) => ({ ...x, [fileId]: internal })); } };
}
export type InternalChoice = ReturnType<typeof useInternalColumns>;

/** Beside the attachments of the composer: for each file, which columns the AI is not given, or is, and the other choice. */
export function InternalNotes({ files, internal, disabled }: { files: Record<string, string>; internal: InternalChoice; disabled: boolean }) {
  const t = useT();
  const { lang } = useLang();
  // The list scrolls, so the file added last, which nobody has decided about, comes first.
  const shown = Object.entries(internal.columns).filter(([id]) => files[id]).reverse();
  if (!shown.length) return null;
  return (
    <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
      {shown.map(([id, { columns, included }]) => (
        <div key={id} className="note flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs">
          <span className="min-w-0 break-words">
            {t(included ? "「{file}」的内部列会交给 AI：{names}" : "「{file}」有几列像内部信息，不会交给 AI：{names}", { file: files[id], names: listed(columns, lang) })}
          </span>
          <button type="button" className="btn-ghost h-8 px-3 text-xs" disabled={disabled || internal.saving} onClick={() => void internal.choose([id], !included)}>
            {t(included ? "以后不带" : "带上")}
          </button>
        </div>
      ))}
      {internal.error && <p role="alert" className="px-1 text-xs">{sentence(lang, internal.error)}</p>}
    </div>
  );
}

/**
 * In the middle of a new project whose first request came with internal columns: the request, and whether to include them. Either
 * answer starts the AI. Once the files with such columns are removed there is nothing to ask, and one button starts it.
 */
export function AskInternal({ turn, internal, onStart }: { turn: FirstTurn; internal: InternalChoice; onStart: (include: boolean) => void }) {
  const t = useT();
  const { lang } = useLang();
  const names = [...new Set(turn.attachments.flatMap((a) => internal.columns[a.id]?.columns ?? []))];
  return (
    <div className="m-auto flex max-h-full w-full max-w-[520px] flex-col gap-4 overflow-y-auto px-5 py-6 text-sm text-text">
      <div className="rounded-[18px] bg-background px-4 py-3">
        <div className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words">{turn.message}</div>
        <div className="mt-2 flex flex-wrap gap-1 text-xs">
          {turn.attachments.map((a) => <span key={a.id} className="max-w-full truncate rounded-full bg-surface px-2 py-0.5">{a.name}</span>)}
        </div>
      </div>
      <p className="break-words text-base font-semibold">
        {names.length ? t("这几列像内部信息：{names}。要交给 AI 吗？", { names: listed(names, lang) }) : t("带内部信息的文件已经移除，可以开始写了。")}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={internal.saving} onClick={() => onStart(false)}>{t(names.length ? "不带，开始写" : "开始写")}</button>
        {names.length > 0 && <button type="button" className="btn-ghost" disabled={internal.saving} onClick={() => onStart(true)}>{t("带上，开始写")}</button>}
      </div>
      {internal.error && <p role="alert">{sentence(lang, internal.error)}</p>}
    </div>
  );
}
