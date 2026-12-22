"use client";
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, Plus, X } from "lucide-react";
import { useT } from "@/components/i18n";
import { UPLOAD_ACCEPT } from "@/lib/extract/formats";

/**
 * Enter sends; Shift+Enter, and Enter while an input method is composing (Chinese, Japanese…), stay in the text.
 * keyCode 229 covers browsers that end composition before this keydown fires.
 */
function sendsOnEnter(e: KeyboardEvent<HTMLTextAreaElement>) {
  return e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229;
}

/** Capsule input at the bottom of the AI panel, with the "editing page N ✕" line above it; grows with its text. */
export function PanelComposer({ value, onChange, onSubmit, disabled = false, placeholder, selectedLabel, onClearSelected, onFiles, attachments, busy = false, sendEmpty = false }: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
  placeholder: string;
  selectedLabel: string | null;
  /** Omitted when nothing is selected: the line then names the default target without a clear button. */
  onClearSelected?: () => void;
  onFiles?: (f: FileList) => void;
  attachments?: ReactNode;
  busy?: boolean;
  /** Lets the turn be sent with nothing typed, when files that are ready to go say enough. */
  sendEmpty?: boolean;
}) {
  const t = useT();
  const file = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const blocked = disabled || busy;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <div className="flex flex-col gap-1.5">
      {selectedLabel && (
        <div className="ml-3 flex items-center gap-1 text-xs text-muted">
          <span className="truncate">{selectedLabel}</span>
          {onClearSelected && (
            <button type="button" onClick={onClearSelected} aria-label={t("取消选择")} className="flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-hover">
              <X size={12} />
            </button>
          )}
        </div>
      )}
      {attachments}
      <form aria-busy={busy} onSubmit={(e) => { e.preventDefault(); if (!blocked && (value.trim() || sendEmpty)) onSubmit(); }}
        className="composer-shadow flex min-h-12 items-end gap-1 rounded-[28px] border border-line bg-background p-1">
        {onFiles && (
          <>
            <button type="button" onClick={() => file.current?.click()} disabled={blocked} aria-label={t("添加文件")}
              className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-hover disabled:opacity-45">
              <Plus size={22} />
            </button>
            <input ref={file} type="file" multiple hidden accept={UPLOAD_ACCEPT} onChange={(e) => { if (e.target.files?.length) onFiles(e.target.files); e.target.value = ""; }} />
          </>
        )}
        <textarea ref={box} rows={1} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder={placeholder} aria-label={placeholder}
          onKeyDown={(e) => { if (sendsOnEnter(e)) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
          className={`max-h-40 min-w-0 flex-1 resize-none bg-transparent py-2.5 text-sm leading-5 outline-none placeholder:text-placeholder ${onFiles ? "" : "pl-3"}`} />
        <button type="submit" disabled={blocked || !(value.trim() || sendEmpty)} aria-label={t("发送")}
          className="m-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-text text-white disabled:cursor-not-allowed disabled:bg-send">
          <ArrowUp size={18} strokeWidth={2.5} />
        </button>
      </form>
    </div>
  );
}
