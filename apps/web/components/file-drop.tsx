"use client";
import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import { UPLOAD_ACCEPT } from "@/lib/extract/formats";
import { msg, readMessage, sentence, type Message } from "@/lib/i18n/errors";
import { sendFile, uploadProblem } from "@/lib/upload-client";

type Kept = { name: string; key: string | null };
/** `unsure`: the file was handed over and no answer came, so it may have been kept. */
type Item = { id: number; name: string; key?: string | null; is: "sending" | "kept" | "refused" | "unsure" | "checking"; why?: Message; looked?: boolean };

/** Where someone adds files for their AI app. One is sent and read at a time; what the server has is what counts as received. */
export function FileDrop({ note, space, app, kept, most, mb }: { note: string; space: string; app: string; kept: Kept[]; most: number; mb: number }) {
  const t = useT(), { lang } = useLang();
  const [items, setItems] = useState<Item[]>(() => kept.map((f, id) => ({ id, ...f, is: "kept" })));
  const [extra, setExtra] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null), next = useRef(kept.length), line = useRef<Promise<void>>(Promise.resolve());

  const change = (id: number, to: Partial<Item>) => setItems((all) => all.map((i) => (i.id === id ? { ...i, ...to } : i)));
  const ask = (body: { key?: string }) => fetch("/api/connect/files", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note, ...body }) });

  /** Asks the server whether the file at `key` is there. Null when that got no answer either. */
  async function has(key: string): Promise<boolean | null> {
    try {
      const res = await ask({}), { files } = await res.json() as { files?: Kept[] };
      return res.ok && files ? files.some((f) => f.key === key) : null;
    } catch { return null; }
  }
  async function check(id: number, key: string) {
    change(id, { is: "checking" });
    const there = await has(key);
    change(id, there ? { is: "kept" } : { is: "unsure", why: msg("upload.unsure"), looked: there === false });
  }
  async function send(id: number, file: File) {
    let key: string;
    try { key = await sendFile(file, space); } catch (e) { return change(id, { is: "refused", why: uploadProblem(e) }); }
    change(id, { key });
    let why: Message;
    try {
      const res = await ask({ key });
      if (res.ok) return change(id, { is: "kept" });
      why = readMessage((await res.json()).error);
    } catch { return check(id, key); }
    // an error that is not one of our reasons comes from the host, which does not know what became of the file
    return why.code === "unknown" || why.code === "upload.unsure" ? check(id, key) : change(id, { is: "refused", why });
  }

  function add(list: FileList | null) {
    if (!list?.length) return;
    const room = Math.max(0, most - items.filter((i) => i.is !== "refused").length), files = [...list];
    setExtra(files.slice(room).map((f) => f.name));
    const taken = files.slice(0, room).map((file) => ({ id: next.current++, file }));
    setItems((all) => [...all, ...taken.map(({ id, file }) => ({ id, name: file.name, is: "sending" as const }))]);
    for (const { id, file } of taken) line.current = line.current.then(() => send(id, file));
  }

  const count = items.filter((i) => i.is === "kept").length, complete = count > 0 && items.every((i) => i.is === "kept") && extra.length === 0;
  return (
    <div className="mt-6">
      <input ref={picker} type="file" multiple accept={UPLOAD_ACCEPT} className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      <button type="button" onClick={() => picker.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); add(e.dataTransfer.files); }}
        className={`flex w-full flex-col items-center gap-3 rounded-2xl border border-dashed border-line px-5 py-10 text-[15px] hover:bg-hover ${dragging ? "bg-surface" : "bg-background"}`}>
        <Upload size={22} aria-hidden />{t("把文件拖到这里，或点击选择")}
      </button>
      <p className="mt-3 text-[13px] text-muted">{t("Word、Excel、PPT、PDF、图片都可以。最多 {n} 个，每个不超过 {mb} MB。", { n: most, mb })}</p>
      {extra.length > 0 && <p role="alert" className="note-warn mt-3 wrap-anywhere">{t("一次最多 {n} 个文件，这些没有上传：{names}", { n: most, names: extra.join(lang === "zh" ? "、" : ", ") })}</p>}
      <ul aria-live="polite" className="mt-5 space-y-3 text-[14px]">
        {items.map((i) => (
          <li key={i.id} className="wrap-anywhere">
            <p>{i.name}</p>
            <p className="text-muted">
              {i.is === "kept" ? t("已收到") : i.is === "sending" || i.is === "checking" ? t("正在上传和读取…") : i.is === "refused" ? t("没有收下：{reason}", { reason: sentence(lang, i.why!) }) : sentence(lang, i.why!)}
            </p>
            {i.is === "unsure" && i.looked && <p className="text-muted">{t("还没有找到这个文件。大文件要多读一会儿，请过一会儿再看。")}</p>}
            {i.is === "unsure" && <button type="button" className="link" onClick={() => void check(i.id, i.key!)}>{t("再看一次")}</button>}
          </li>
        ))}
      </ul>
      {complete && <p role="status" className="mt-6 rounded-2xl bg-surface px-5 py-4 text-[15px]">{t("收到 {n} 个文件。回到 {app}，告诉它文件传好了。", { n: count, app })}</p>}
    </div>
  );
}
