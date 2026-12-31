"use client";
import { useRef, type ReactNode, type RefObject } from "react";
import { ArrowUp, Loader2, Plus, Square, X } from "lucide-react";
import { useT } from "@/components/i18n";
import { GrowingTextarea } from "@/components/growing-textarea";
import { UPLOAD_ACCEPT } from "@/lib/extract/formats";

/** Capsule input at the bottom of the AI panel, with the "editing page N ✕" line above it; grows with its text. */
export function PanelComposer({ value, onChange, onSubmit, onStop, stopping = false, disabled = false, placeholder, selectedLabel, onClearSelected, onFiles, attachments, busy = false, sendEmpty = false, box }: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  /** When set, replaces the Send button with a Stop button to abort the user's running AI turn. */
  onStop?: () => void;
  stopping?: boolean;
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
  box?: RefObject<HTMLTextAreaElement | null>;
}) {
  const t = useT();
  const file = useRef<HTMLInputElement>(null);
  const blocked = disabled || busy || stopping;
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
        <GrowingTextarea box={box} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder={placeholder} aria-label={placeholder}
          className={`max-h-40 py-2.5 text-sm leading-5 ${onFiles ? "" : "pl-3"}`} />
        {onStop ? (
          <button key="stop" type="button" onClick={(e) => { e.preventDefault(); onStop(); }} disabled={stopping} aria-label={t(stopping ? "正在停止" : "停止")}
            className="m-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-text text-white disabled:cursor-not-allowed disabled:opacity-45">
            {stopping ? <Loader2 size={14} className="animate-spin" /> : <Square size={14} fill="currentColor" />}
          </button>
        ) : (
          <button key="send" type="submit" disabled={blocked || !(value.trim() || sendEmpty)} aria-label={t("发送")}
            className="m-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-text text-white disabled:cursor-not-allowed disabled:bg-send">
            <ArrowUp size={18} strokeWidth={2.5} />
          </button>
        )}
      </form>
    </div>
  );
}
