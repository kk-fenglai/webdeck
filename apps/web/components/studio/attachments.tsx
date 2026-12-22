"use client";
import { useState } from "react";
import { X } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import { UserError } from "@/lib/errors";
import { translateMsg } from "@/lib/i18n/core";
import { attachFile, uploadProblem } from "@/lib/upload-client";

export type Attachment = { key: string; name: string; id?: string; status: "uploading" | "ready" | "failed"; error?: string };

/** Files added to the composer of a studio whose project is in `space`, uploaded to `url` one by one as they arrive; `onReady` learns each stored file. */
export function useAttachments(url: string, space: string, onReady: (id: string, name: string) => void) {
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  async function upload(list: FileList | File[]) {
    for (const file of Array.from(list)) {
      const key = `${file.name}-${Date.now()}-${Math.random()}`;
      setAttachments((xs) => [...xs, { key, name: file.name, status: "uploading" }]);
      try {
        const res = await attachFile(url, file, space);
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new UserError(json.error || "上传失败");
        if (json.status === "failed") throw new UserError(json.error || "读取失败");
        onReady(json.fileId, json.name);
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

/** The composer's file chips: name, upload state or why it failed, and a remove button. */
export function AttachmentChips({ attachments, onRemove }: { attachments: Attachment[]; onRemove: (key: string) => void }) {
  const t = useT();
  const { lang } = useLang();
  if (attachments.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5 px-1">
      {attachments.map((a) => (
        <span key={a.key} title={a.error && translateMsg(lang, a.error)} className="inline-flex h-8 max-w-full items-center gap-1 rounded-full bg-surface pl-3 pr-1 text-xs">
          <span className="truncate">{a.name}{a.status === "uploading" ? ` · ${t("上传中")}` : a.status === "failed" ? ` · ${a.error ? translateMsg(lang, a.error) : t("失败")}` : ""}</span>
          <button type="button" aria-label={t("移除")} onClick={() => onRemove(a.key)}
            className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover"><X size={14} /></button>
        </span>
      ))}
    </div>
  );
}
