"use client";
import { useState } from "react";
import { FilePicker } from "@/components/client";
import { useT } from "@/components/i18n";
import { UPLOAD_ACCEPT } from "@/lib/extract/formats";
import { sendFile } from "@/lib/upload-client";
import { addUploads } from "./actions";

/** Sends each file straight to storage, then hands the keys to the server to read and extract. */
export function UploadForm({ space }: { space: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const files = new FormData(e.currentTarget).getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (!files.length) return;
    setBusy(true);
    const keys: string[] = [];
    const failed: string[] = [];
    for (const f of files) {
      try { keys.push(await sendFile(f, space)); } catch (err) { failed.push(`${f.name}：${(err as Error).message}`); }
    }
    await addUploads(space, keys, failed.join("；") || null);
  }
  return (
    <form onSubmit={submit} className="card space-y-4">
      <div className="label">{t("上传资料")}</div>
      <FilePicker name="files" accept={UPLOAD_ACCEPT} />
      <p className="text-[12px] text-muted">{t("PDF、Excel / CSV、PPT、Word、图片，单个 ≤ 50MB。Excel 和 CSV 按表头直接解析；PDF 和 PPT 由 Claude 抽取，每个参数都带页码来源。")}</p>
      <button className="btn-primary" type="submit" disabled={busy}>{t(busy ? "上传中…" : "上传并抽取")}</button>
    </form>
  );
}
