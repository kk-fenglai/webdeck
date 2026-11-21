"use client";
import { useState } from "react";
import { useT } from "@/components/i18n";

export function CopyButton({ text, label = "复制", className = "btn-ghost" }: { text: string; label?: string; className?: string }) {
  const [ok, setOk] = useState(false);
  const t = useT();
  return (
    <button type="button" className={className} onClick={async () => { try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); } catch {} }}>
      {ok ? t("已复制") : t(label)}
    </button>
  );
}

export function ConfirmButton({ children, confirm, className = "btn-danger", ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { confirm: string }) {
  return (
    <button {...rest} className={className} onClick={(e) => { if (!window.confirm(confirm)) e.preventDefault(); }}>
      {children}
    </button>
  );
}

/** File input with a translated button and file list; the browser's own "Choose files" text follows the OS language. */
export function FilePicker({ name, accept, multiple = true }: { name: string; accept?: string; multiple?: boolean }) {
  const t = useT();
  const [names, setNames] = useState<string[]>([]);
  return (
    <label className="flex min-w-0 cursor-pointer items-center gap-3">
      <input type="file" name={name} accept={accept} multiple={multiple} className="sr-only"
        onChange={(e) => setNames(Array.from(e.target.files ?? []).map((f) => f.name))} />
      <span className="btn-ghost h-9 shrink-0 px-4">{t("选择文件")}</span>
      <span className="min-w-0 truncate text-[14px] text-muted">{names.length ? names.join("、") : t("未选择文件")}</span>
    </label>
  );
}
