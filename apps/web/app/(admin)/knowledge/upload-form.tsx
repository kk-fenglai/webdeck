"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FilePicker } from "@/components/client";
import { useLang, useT } from "@/components/i18n";
import { msg, readMessage, sentence, type Message } from "@/lib/i18n/errors";
import { UPLOAD_ACCEPT } from "@/lib/extract/formats";
import { attachKey, sendFile, uploadProblem } from "@/lib/upload-client";

/**
 * Sends each file straight to storage and has the server read it before the next one is sent, so what happens to one leaves
 * the others alone. `errorShown`: the page's address holds the error of something done before.
 */
export function UploadForm({ space, errorShown }: { space: string; errorShown: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  /** Which file of how many is on its way. */
  const [sending, setSending] = useState<{ i: number; n: number } | null>(null);
  /** Files of the last upload that did not arrive, or may not have. */
  const [lost, setLost] = useState<{ name: string; reason: Message }[]>([]);
  const [problem, setProblem] = useState<Message | null>(null);
  /** Files handed over are no longer chosen, so a second click cannot send them again. */
  const [handedOver, setHandedOver] = useState(0);
  const busy = sending !== null;
  useEffect(() => {
    if (!busy) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [busy]);
  /** A link inside the site takes the form away, and the files after this one are still sent. */
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  /** Why the file did not arrive, or null. */
  async function send(file: File, onStored: () => void): Promise<Message | null> {
    let key: string;
    try { key = await sendFile(file, space); } catch (err) { return uploadProblem(err); }
    onStored();
    const res = await attachKey(`/api/knowledge?space=${encodeURIComponent(space)}`, key).catch(() => null);
    const said = await res?.json().catch(() => null);
    if (res?.ok) { if (here.current && said?.current) router.refresh(); return null; }
    return said?.error ? readMessage(said.error) : msg("upload.unanswered");
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // with nothing chosen, a form holds one file without a name
    const files = new FormData(e.currentTarget).getAll("files").filter((f): f is File => f instanceof File && f.name !== "");
    setProblem(files.length ? null : msg("upload.none"));
    if (!files.length) return;
    setLost([]);
    let stored = 0;
    try {
      for (const [i, file] of files.entries()) {
        setSending({ i: i + 1, n: files.length });
        const reason = await send(file, () => { if (!stored++) setHandedOver((n) => n + 1); });
        if (reason) setLost((xs) => [...xs, { name: file.name, reason }]);
      }
    } finally {
      setSending(null);
    }
    if (stored && errorShown && here.current) router.replace("/knowledge");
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
      {sending && <p className="text-[12px] text-muted">{sending.n > 1 ? t("正在上传第 {i} 份，共 {n} 份。请先不要关闭这个页面，关掉后还没传的不会继续传。", sending) : t("正在上传。请先不要关闭这个页面。")}</p>}
    </form>
  );
}
