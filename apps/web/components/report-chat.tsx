"use client";
import { useEffect, useRef, useState } from "react";
import { themeIndex } from "@webdeck/deck";
import { useT } from "@/components/i18n";
import { Menu } from "@/components/report-menus";
import type { StudioMessage, StudioProps, Turn } from "@/components/report-studio";

type Attachment = { key: string; name: string; id?: string; status: "uploading" | "ready" | "failed"; error?: string };

/** Left pane of the report studio: department/period/theme tags, the conversation, and the input with file drop. */
export function ReportChat({ deck, theme, onTheme, canEdit, messages, turn, turnError, selected, onClearSelected, onFileLinked, onSend }: {
  deck: StudioProps["deck"];
  theme: string;
  onTheme: (slug: string) => void;
  canEdit: boolean;
  messages: (StudioMessage & { failed: boolean })[];
  turn: Turn | null;
  turnError: string | null;
  selected: number | null;
  onClearSelected: () => void;
  onFileLinked: (f: { id: string; name: string }) => void;
  onSend: (message: string, attachments: { id: string; name: string }[], slideIndex: number | null, replaceId?: string) => void;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [messages.length, turn?.slides.length, turn?.reply, turnError]);

  const busy = turn !== null;
  const uploading = attachments.some((a) => a.status === "uploading");
  const canSend = canEdit && !busy && !uploading && !!text.trim();

  async function upload(list: FileList | File[]) {
    for (const file of Array.from(list)) {
      const key = `${file.name}-${Date.now()}-${Math.random()}`;
      setAttachments((xs) => [...xs, { key, name: file.name, status: "uploading" }]);
      const body = new FormData();
      body.append("file", file);
      try {
        const res = await fetch(`/api/reports/${deck.id}/files`, { method: "POST", body });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || t("上传失败"));
        if (json.status === "failed") throw new Error(t("读取失败"));
        onFileLinked({ id: json.fileId, name: json.name });
        setAttachments((xs) => xs.map((a) => (a.key === key ? { ...a, id: json.fileId, status: "ready" } : a)));
      } catch (e) {
        setAttachments((xs) => xs.map((a) => (a.key === key ? { ...a, status: "failed", error: (e as Error).message } : a)));
      }
    }
  }

  const submit = () => {
    if (!canSend) return;
    const ready = attachments.filter((a) => a.status === "ready" && a.id).map((a) => ({ id: a.id!, name: a.name }));
    onSend(text.trim(), ready, selected);
    setText("");
    setAttachments([]);
  };

  const themeName = themeIndex.find((x) => x.slug === theme)?.name ?? theme;
  const tag = "border border-black px-2 py-0.5 text-[12px]";

  return (
    <section className="flex w-[380px] shrink-0 flex-col border-r border-black" aria-label={t("对话")}>
      <div className="flex flex-wrap gap-2 border-b border-black px-4 py-3">
        <span className={tag}>{t("部门")} {deck.department || "—"}</span>
        <span className={`${tag} font-mono`}>{deck.period || "—"}</span>
        <Menu label={`${t("主题")} ${themeName}`} align="left" disabled={!canEdit} buttonClass="px-2 py-0.5 text-[12px]" panelClass="max-h-[60vh] w-[280px] overflow-auto">
          {(close) => (
            <ul role="listbox" aria-label={t("主题")}>
              {themeIndex.map((x) => (
                <li key={x.slug}>
                  <button type="button" role="option" aria-selected={x.slug === theme}
                    className={`block w-full px-3 py-2 text-left ${x.slug === theme ? "bg-black text-white" : "hover:underline"}`}
                    onClick={() => { close(); if (x.slug !== theme) onTheme(x.slug); }}>
                    <span className="font-semibold">{x.name}</span> <span>{x.tagline}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Menu>
      </div>

      <div ref={list} className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 text-[14px] leading-[1.55]">
        {messages.length === 0 && !busy && (
          <p>{t(canEdit ? "把 Word、Excel、PDF 拖到下面，说一句要做什么，比如「明天给老板做 Q3 汇报」。" : "这份汇报你只能查看。")}</p>
        )}
        {messages.map((m, i) => (m.role === "user" ? (
          <div key={m.id} className="self-end max-w-[88%]">
            <div className="bg-black px-3 py-2 text-white">
              {m.slideIndex !== null && <div className="text-[12px]">{t("第 {n} 页", { n: m.slideIndex + 1 })}</div>}
              <div className="whitespace-pre-wrap">{m.content}</div>
              {m.attachments.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1 text-[12px]">
                  {m.attachments.map((a) => <span key={a.id} className="border border-white px-1">{a.name || t("文件已删除")}</span>)}
                </div>
              )}
            </div>
            {m.failed && !(busy && i === messages.length - 1) && (
              <div className="mt-1 text-right text-[12px]">
                {i === messages.length - 1 && turnError ? `${turnError} · ` : ""}{t("未完成，")}
                <button type="button" className={`underline ${!canEdit || busy ? "cursor-not-allowed" : ""}`} disabled={!canEdit || busy}
                  onClick={() => onSend(m.content, m.attachments.filter((a) => a.name), m.slideIndex, m.id)}>{t("重试")}</button>
              </div>
            )}
          </div>
        ) : (
          <div key={m.id} className="max-w-[92%] border border-black px-3 py-2">
            <div className="whitespace-pre-wrap">{m.content || t("已完成。")}</div>
            {m.notices && m.notices.length > 0 && (
              <ul className="mt-2 border-t border-black pt-2 text-[12px]">
                {m.notices.map((n, k) => <li key={k}>· {n}</li>)}
              </ul>
            )}
          </div>
        )))}
        {busy && (
          <div className="max-w-[92%] border border-dashed border-black px-3 py-2">
            {turn.reply || (turn.slides.length ? t("已写好 {n} 页…", { n: turn.slides.length }) : t("正在读材料…"))}
          </div>
        )}
      </div>

      {canEdit && (
        <div className={`border-t border-black px-4 py-3 ${dragging ? "outline outline-2 -outline-offset-4 outline-black" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files); }}>
          {selected !== null && (
            <div className="mb-2 flex items-center gap-2 text-[12px]">
              <span className="bg-black px-2 py-0.5 text-white">{t("正在改第 {n} 页", { n: selected + 1 })}</span>
              <button type="button" aria-label={t("取消选中")} className="px-1" onClick={onClearSelected}>✕</button>
            </div>
          )}
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1 text-[12px]">
              {attachments.map((a) => (
                <span key={a.key} className={`border border-black px-1 ${a.status === "uploading" ? "border-dashed" : ""}`} title={a.error}>
                  {a.name}{a.status === "uploading" ? ` · ${t("上传中")}` : a.status === "failed" ? ` · ${a.error ?? t("失败")}` : ""}
                  <button type="button" className="ml-1" aria-label={t("移除")} onClick={() => setAttachments((xs) => xs.filter((x) => x.key !== a.key))}>✕</button>
                </span>
              ))}
            </div>
          )}
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000}
            placeholder={t("说一句话让 AI 改，或拖入文件…")}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
            className="block w-full resize-none border border-black bg-white p-2 text-[14px]" />
          <div className="mt-2 flex items-center justify-between text-[13px]">
            <button type="button" className="underline-offset-4 hover:underline" onClick={() => picker.current?.click()}>{t("添加文件")}</button>
            <input ref={picker} type="file" multiple hidden accept=".docx,.xlsx,.xls,.csv,.pdf,.txt,.md"
              onChange={(e) => { if (e.target.files?.length) upload(e.target.files); e.target.value = ""; }} />
            <button type="button" onClick={submit} disabled={!canSend}
              className={`h-8 border border-black px-4 ${canSend ? "bg-black text-white" : "border-dashed"}`}>{t(busy ? "生成中…" : "发送")}</button>
          </div>
        </div>
      )}
    </section>
  );
}
