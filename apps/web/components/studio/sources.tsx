"use client";
import { useEffect, useRef, useState } from "react";
import { FileText, X } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import type { InternalChoice } from "@/components/studio/internal-columns";
import { UserError } from "@/lib/errors";
import { msg, readMessage, sentence, type Message } from "@/lib/i18n/errors";
import { noAnswer, whyRefused } from "@/lib/no-answer";
import type { Removed } from "@/lib/slides/remove-file";
import { attachFile, uploadProblem } from "@/lib/upload-client";

/** A file in the composer. "removing": crossed out while it was uploading, until the server has let go of it. */
export type Attachment = { key: string; name: string; id?: string; status: "uploading" | "ready" | "failed" | "removing"; error?: Message };

/** What came of removing a file, shown where it was removed: beside the composer or in the list. */
type Outcome = { at: "composer" | "list"; name: string } & ({ removed: Removed } | { error: Message });

/**
 * The files of a studio's project: the ones the AI is given (`files`, by id), and the ones in the composer, uploaded one
 * by one as they arrive. A file is out of both only once the server has removed it.
 */
export function useSources({ deckId, space, initial, internal }: { deckId: string; space: string; initial: Record<string, string>; internal: InternalChoice }) {
  const [files, setFiles] = useState(initial);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /** The file whose cross was clicked, until it is removed or stays; `agreed` once the person said yes. */
  const [removing, setRemoving] = useState<{ id: string; agreed: boolean } | null>(null);
  /** Keys of files crossed out while they were uploading. */
  const crossed = useRef(new Set<string>());
  const url = `/api/slides/${deckId}/files`;
  const t = useT();
  const change = (key: string, next: Partial<Attachment>) => setAttachments((xs) => xs.map((a) => (a.key === key ? { ...a, ...next } : a)));

  function forget(ids: string[]) {
    setFiles((x) => Object.fromEntries(Object.entries(x).filter(([id]) => !ids.includes(id))));
    setAttachments((xs) => xs.filter((a) => !a.id || !ids.includes(a.id)));
    internal.forget(ids);
  }

  /** The composer's files went out with a message, and what it said about them is over. */
  function sent() {
    setAttachments([]);
    setOutcome((x) => (x?.at === "composer" ? null : x));
  }

  /** The server did not send a message because these files of it had been removed, in another window or by someone else. */
  function gone(ids: string[], error: Message) {
    setOutcome({ at: "composer", name: ids.map((id) => files[id]).filter(Boolean).join(", "), error });
    forget(ids);
  }

  /** Asks whether to remove a file, saying what becomes of it. `again`: they agreed already, but to something else. */
  function agrees(name: string, deletes: boolean, again = false): boolean {
    const question = t(deletes ? "移除「{file}」？文件会永久删掉，找不回来，要用得重新上传。AI 以后不会再读到它，已经写进页面的内容会留下。"
      : "移除「{file}」？文件本身不会删，但这个工程的 AI 不会再读到它，已经写进页面的内容会留下。", { file: name });
    if (!window.confirm(again ? `${t("还没有移除。刚才说的情况变了，请再看一遍。")}\n\n${question}` : question)) return false;
    setOutcome(null);
    return true;
  }

  /**
   * Resolves to whether the server removed it. `told`: what the person has agreed to already, that the file is deleted or
   * that it is not. The server removes it only if that is so, and otherwise says what is, which they are asked about here.
   */
  async function remove(id: string, name: string, at: Outcome["at"], told?: boolean): Promise<boolean> {
    try {
      for (;;) {
        setRemoving({ id, agreed: told !== undefined });
        const res = await fetch(url, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ fileId: id, deletes: told }) });
        const json = await res.json().catch((e) => { if (res.ok) throw e; return {}; });
        if (res.ok) {
          forget([id]);
          setOutcome({ at, name, removed: json });
          return true;
        }
        if (typeof json.deletes !== "boolean") { setOutcome({ at, name, error: whyRefused(res.status, json.error, msg("source.remove"), "step.unknown") }); return false; }
        if (!agrees(name, json.deletes, told !== undefined)) return false;
        told = json.deletes;
      }
    } catch (e) {
      setOutcome({ at, name, error: noAnswer(e, "step.unknown") });
      return false;
    } finally {
      setRemoving(null);
    }
  }

  async function upload(list: FileList | File[]) {
    for (const file of Array.from(list)) {
      const key = `${file.name}-${Date.now()}-${Math.random()}`;
      setAttachments((xs) => [...xs, { key, name: file.name, status: "uploading" }]);
      let id: string | undefined;
      try {
        const res = await attachFile(url, file, space);
        const json = await res.json().catch(() => ({}));
        // a file that could not be read is attached too, with the reason
        id = json.fileId;
        if (crossed.current.has(key) && id && await remove(id, file.name, "composer", true)) { setAttachments((xs) => xs.filter((a) => a.key !== key)); continue; }
        if (!res.ok || !id || json.status === "failed") throw new UserError(readMessage(json.error));
        const stored = id;
        setFiles((x) => ({ ...x, [stored]: json.name }));
        internal.learn(stored, json.internal);
        change(key, { id, status: "ready" });
      } catch (e) {
        if (crossed.current.has(key) && !id) setAttachments((xs) => xs.filter((a) => a.key !== key));
        else change(key, { id, status: "failed", error: uploadProblem(e) });
      } finally {
        crossed.current.delete(key);
      }
    }
  }

  /** The cross on a file in the composer. */
  async function cross(a: Attachment) {
    if (a.status === "uploading") {
      // a new upload is this project's alone; the server still checks that once it is there
      if (!agrees(a.name, true)) return;
      crossed.current.add(a.key);
      change(a.key, { status: "removing" });
    } else if (a.id) await remove(a.id, a.name, "composer");
    else setAttachments((xs) => xs.filter((x) => x.key !== a.key));
  }
  const leaving = (a: Attachment) => a.status === "removing" || (!!removing?.agreed && removing.id === a.id);

  return {
    files, gone, sent, upload, cross, outcome, dismiss: () => setOutcome(null), removing: removing !== null, leaving, attachments, setAttachments,
    remove: (id: string) => remove(id, files[id], "list"),
    /** The files of a message that the project still has. */
    still: <A extends { id: string }>(sent: A[]) => sent.filter((a) => a.id in files),
    uploading: attachments.some((a) => a.status === "uploading" || leaving(a)),
    ready: attachments.filter((a) => a.status === "ready" && a.id).map((a) => ({ id: a.id!, name: a.name })),
  };
}
export type Sources = ReturnType<typeof useSources>;

/** That a file was removed, and where what the AI wrote from it still stands; or why it was not removed. */
function RemovalNote({ outcome, of, onClose }: { outcome: Outcome; of: "slides" | "page"; onClose: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const note = useRef<HTMLDivElement>(null);
  // the list of sources scrolls, and the file crossed out may have been far from here
  useEffect(() => { note.current?.scrollIntoView({ block: "nearest" }); }, [outcome]);
  const close = <button type="button" aria-label={t("关闭")} onClick={onClose} className="-mr-2 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-hover"><X size={14} /></button>;
  if ("error" in outcome) {
    return <div ref={note} role="alert" className="note-warn flex items-start gap-2 text-xs"><p className="min-w-0 flex-1 break-words">{outcome.name} · {sentence(lang, outcome.error)}</p>{close}</div>;
  }
  const { written, pages, values, deleted } = outcome.removed;
  const list = (xs: (string | number)[]) => xs.join(lang === "zh" ? "、" : ", ");
  return (
    <div ref={note} role="status" className={`note flex items-start gap-2 text-xs ${outcome.at === "composer" ? "max-h-40 overflow-y-auto" : ""}`}>
      <div className="flex min-w-0 flex-1 flex-col gap-1 break-words">
      <p>{t("已移除「{file}」，AI 不会再读到它。", { file: outcome.name })}</p>
      {deleted && <p>{t("文件已经永久删掉，要用得重新上传。")}</p>}
      {written && <p className="font-semibold">{t("已经写进页面的内容还在，请检查。")}</p>}
      {pages.length > 0 && <p>{t("第 {pages} 页用到了它的数字：{names}", { pages: list(pages), names: list(values) })}</p>}
      {written && <p>{t(of === "slides" ? "抄进正文的文字认不出是哪几页，请从头看一遍。" : "认不出是哪几处，请把页面从头看一遍。")}</p>}
      </div>
      {close}
    </div>
  );
}

type ListProps = { sources: Sources; canEdit: boolean; writing: boolean; of: "slides" | "page" };

/** The project's files in the left pane, each with a cross for whoever may edit. Undefined when there is nothing to show. */
export function sourceList(p: ListProps) {
  return Object.keys(p.sources.files).length || p.sources.outcome?.at === "list" ? <SourceList {...p} /> : undefined;
}

function SourceList({ sources, canEdit, writing, of }: ListProps) {
  const t = useT();
  return (
    <div className="pb-3">
      <div className="px-5 pb-1.5 pt-4 text-xs text-muted">{t("素材")}</div>
      {canEdit && writing && <p className="px-5 pb-1.5 text-xs text-muted">{t("AI 写完后才能移除")}</p>}
      {sources.outcome?.at === "list" && <div className="px-3 pb-2"><RemovalNote outcome={sources.outcome} of={of} onClose={sources.dismiss} /></div>}
      <ul className="flex flex-col gap-0.5 px-3">
        {Object.entries(sources.files).map(([id, name]) => (
          <li key={id} title={name} className="flex h-9 items-center gap-2.5 px-2.5 text-sm">
            <FileText size={16} className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {canEdit && (
              <button type="button" aria-label={t("移除「{file}」", { file: name })} disabled={writing || sources.removing} onClick={() => void sources.remove(id)}
                className="-mr-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover disabled:opacity-45"><X size={14} /></button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The composer's file chips: name, upload state and a cross, which also takes the file out of the project. A file that failed has its whole reason under its name. */
export function AttachmentChips({ sources, writing, of }: { sources: Sources; writing: boolean; of: "slides" | "page" }) {
  const t = useT();
  const { lang } = useLang();
  const { attachments, outcome } = sources;
  return (
    <>
      {outcome?.at === "composer" && <RemovalNote outcome={outcome} of={of} onClose={sources.dismiss} />}
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-1">
          {attachments.map((a) => (
            <span key={a.key} className={`inline-flex max-w-full gap-1 bg-surface pl-3 pr-1 text-xs ${a.error ? "items-start rounded-2xl py-1" : "h-8 items-center rounded-full"}`}>
              <span className="min-w-0 py-1">
                <span className="block truncate">{a.name}{a.status === "uploading" ? ` · ${t("上传中")}` : sources.leaving(a) ? ` · ${t("正在移除")}` : a.status === "failed" && !a.error ? ` · ${t("失败")}` : ""}</span>
                {a.error && <span role="status" className="mt-0.5 block break-words text-muted">{sentence(lang, a.error)}</span>}
              </span>
              <button type="button" aria-label={t("移除")} disabled={writing || sources.removing || sources.leaving(a)} onClick={() => void sources.cross(a)}
                className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover disabled:opacity-45"><X size={14} /></button>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
