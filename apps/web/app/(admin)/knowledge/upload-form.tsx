"use client";
import { useState } from "react";
import { FilePicker } from "@/components/client";
import { useLang, useT } from "@/components/i18n";
import { sentence, type Message } from "@/lib/i18n/errors";
import { UPLOAD_ACCEPT } from "@/lib/extract/formats";
import { sendFile, uploadProblem } from "@/lib/upload-client";
import { addUploads } from "./actions";

/** Sends each file straight to storage, then hands the keys to the server to read and extract. */
export function UploadForm({ space }: { space: string }) {
  const t = useT();
  const { lang } = useLang();
  const [busy, setBusy] = useState(false);
  /** Files that never reached storage; the server learns only of the others. */
  const [lost, setLost] = useState<{ name: string; reason: Message }[]>([]);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const files = new FormData(e.currentTarget).getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (!files.length) return;
    setBusy(true);
    const keys: string[] = [];
    const failed: typeof lost = [];
    for (const f of files) {
      try { keys.push(await sendFile(f, space)); } catch (err) { failed.push({ name: f.name, reason: uploadProblem(err) }); }
    }
    setLost(failed);
    if (keys.length) await addUploads(space, keys);
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="card space-y-4">
      <div className="label">{t("上传资料")}</div>
      <FilePicker name="files" accept={UPLOAD_ACCEPT} />
      <p className="text-[12px] text-muted">{t("PDF、PPT、Word、Excel 或 CSV，单个 ≤ 50MB。Excel 和 CSV 按表头直接读，不用 AI；其余由 AI 读。每个参数都带来源。图片不会整理成产品卡片。")}</p>
      {lost.length > 0 && <div role="status" className="note-warn text-[14px]">{lost.map((f, i) => <div key={i} className="break-words">{f.name} · {sentence(lang, f.reason)}</div>)}</div>}
      <button className="btn-primary" type="submit" disabled={busy}>{t(busy ? "上传中…" : "上传并抽取")}</button>
    </form>
  );
}
