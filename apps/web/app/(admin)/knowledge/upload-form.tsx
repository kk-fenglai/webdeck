"use client";
import { useState } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { FilePicker } from "@/components/client";
import { useLang, useT } from "@/components/i18n";
import { msg, sentence, type Message } from "@/lib/i18n/errors";
import { UPLOAD_ACCEPT } from "@/lib/extract/formats";
import { sendFile, uploadProblem } from "@/lib/upload-client";
import { addUploads } from "./actions";

/** Sends each file straight to storage, then hands the keys to the server to read and extract. `errorShown`: the page's address holds the error of something done before. */
export function UploadForm({ space, errorShown }: { space: string; errorShown: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  /** Files of the last upload that did not arrive. */
  const [lost, setLost] = useState<{ name: string; reason: Message }[]>([]);
  const [problem, setProblem] = useState<Message | null>(null);
  /** Files handed over are no longer chosen, so a second click cannot send them again. */
  const [handedOver, setHandedOver] = useState(0);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // with nothing chosen, a form holds one file without a name
    const files = new FormData(e.currentTarget).getAll("files").filter((f): f is File => f instanceof File && f.name !== "");
    setProblem(files.length ? null : msg("upload.none"));
    if (!files.length) return;
    setBusy(true);
    setLost([]);
    const sent = new Map<string, string>();
    const failed: typeof lost = [];
    try {
      for (const f of files) {
        try { sent.set(await sendFile(f, space), f.name); } catch (err) { failed.push({ name: f.name, reason: uploadProblem(err) }); }
      }
      if (sent.size) {
        setHandedOver((n) => n + 1);
        const { missing } = await addUploads(space, [...sent.keys()]);
        for (const key of missing) failed.push({ name: sent.get(key)!, reason: msg("upload.missing") });
        if (errorShown) router.replace("/knowledge");
      }
    } catch (err) {
      unstable_rethrow(err);
      setProblem(msg("upload.unanswered"));
    } finally {
      setLost(failed);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} onChange={() => setProblem(null)} className="card space-y-4">
      <div className="label">{t("上传资料")}</div>
      <FilePicker key={handedOver} name="files" accept={UPLOAD_ACCEPT} />
      <p className="text-[12px] text-muted">{t("PDF、PPT、Word、Excel 或 CSV，单个 ≤ 50MB。Excel 和 CSV 按表头直接读，不用 AI；其余由 AI 读。每个参数都带来源。图片不会整理成产品卡片。")}</p>
      {(problem || lost.length > 0) && (
        <div role="status" className="note-warn text-[14px]">
          {problem && <div>{sentence(lang, problem)}</div>}
          {lost.map((f, i) => <div key={i} className="break-words">{f.name} · {sentence(lang, f.reason)}</div>)}
        </div>
      )}
      <button className="btn-primary" type="submit" disabled={busy}>{t(busy ? "上传中…" : "上传并抽取")}</button>
    </form>
  );
}
