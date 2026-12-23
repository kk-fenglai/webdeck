"use client";
import { useState } from "react";
import { X } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import { UserError } from "@/lib/errors";
import { readMessage, sentence, type Message } from "@/lib/i18n/errors";
import type { InternalColumns } from "@/lib/slides/internal-choice";
import { attachFile, uploadProblem } from "@/lib/upload-client";

export type Attachment = { key: string; name: string; id?: string; status: "uploading" | "ready" | "failed"; error?: Message };

/** Files added to the composer of a studio whose project is in `space`, uploaded to `url` one by one as they arrive; `onReady` learns each stored file. */
export function useAttachments(url: string, space: string, onReady: (id: string, name: string, internal: InternalColumns | null) => void) {
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  async function upload(list: FileList | File[]) {
    for (const file of Array.from(list)) {
      const key = `${file.name}-${Date.now()}-${Math.random()}`;
      setAttachments((xs) => [...xs, { key, name: file.name, status: "uploading" }]);
      try {
        const res = await attachFile(url, file, space);
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.status === "failed") throw new UserError(readMessage(json.error));
        onReady(json.fileId, json.name, json.internal ?? null);
        setAttachments((xs) => xs.map((a) => (a.key === key ? { ...a, id: json.fileId, status: "ready" } : a)));
      } catch (e) {
        setAttachments((xs) => xs.map((a) => (a.key === key ? { ...a, status: "failed", error: uploadProblem(e) } : a)));
      }
    }
  }

  return {
    attachments,
    setAttachments,
    upload,
    uploading: attachments.some((a) => a.status === "uploading"),
    ready: attachments.filter((a) => a.status === "ready" && a.id).map((a) => ({ id: a.id!, name: a.name })),
  };
}

/** The composer's file chips: name, upload state and a remove button. A file that failed has its whole reason under its name. */
export function AttachmentChips({ attachments, onRemove }: { attachments: Attachment[]; onRemove: (key: string) => void }) {
  const t = useT();
  const { lang } = useLang();
  if (attachments.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5 px-1">
      {attachments.map((a) => (
        <span key={a.key} className={`inline-flex max-w-full gap-1 bg-surface pl-3 pr-1 text-xs ${a.error ? "items-start rounded-2xl py-1" : "h-8 items-center rounded-full"}`}>
          <span className="min-w-0 py-1">
            <span className="block truncate">{a.name}{a.status === "uploading" ? ` · ${t("上传中")}` : a.status === "failed" && !a.error ? ` · ${t("失败")}` : ""}</span>
            {a.error && <span role="status" className="mt-0.5 block break-words text-muted">{sentence(lang, a.error)}</span>}
          </span>
          <button type="button" aria-label={t("移除")} onClick={() => onRemove(a.key)}
            className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover"><X size={14} /></button>
        </span>
      ))}
    </div>
  );
}
