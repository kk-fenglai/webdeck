"use client";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { BlockedNote } from "@/components/blocked-note";
import { useLang, useT } from "@/components/i18n";
import { sentence, type Message } from "@/lib/i18n/errors";
import { noAnswer } from "@/lib/no-answer";
import { blockedIn } from "@/lib/pages/blocked";
import { finishedPageProblem } from "@/lib/pages/finished";
import { importPage } from "../actions";

export function ImportPageForm({ space }: { space: string }) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const [html, setHtml] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message | null>(null);
  const blocked = useMemo(() => (finishedPageProblem(html) ? [] : blockedIn(html)), [html]);

  const change = (text: string, name = "") => { setHtml(text); setFileName(name); setError(text.trim() && name ? finishedPageProblem(text) : null); };
  const pick = async (file: File | undefined) => { if (file) change(await file.text(), file.name); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !html.trim()) return;
    const problem = finishedPageProblem(html);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    let r: { id: string } | { error: Message };
    try {
      r = await importPage(space, { html, fileName });
    } catch (e) {
      r = { error: noAnswer(e, "save.unknown") };
    }
    if ("error" in r) { setError(r.error); setBusy(false); return; }
    router.push(`/pages/${r.id}`);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-ghost h-9 px-4" disabled={busy} onClick={() => picker.current?.click()}>{t("选择 .html 文件")}</button>
        <span className="min-w-0 truncate text-sm text-muted">{fileName || t("或者把 HTML 代码粘贴在下面")}</span>
        <input ref={picker} type="file" hidden accept=".html,.htm" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <textarea value={html} disabled={busy} onChange={(e) => change(e.target.value)} aria-label={t("网页的 HTML 代码")} placeholder={"<!DOCTYPE html>\n<html>\n…\n</html>"}
        spellCheck={false} className="input-area block h-72 resize-y font-mono text-[13px]" />
      <BlockedNote blocked={blocked} />
      {error && <p role="alert" className="note-warn">{sentence(lang, error)}</p>}
      <button type="submit" className="btn-primary" disabled={busy || !html.trim()}>{busy ? t("正在创建…") : t("创建并进入工作台")}</button>
    </form>
  );
}
