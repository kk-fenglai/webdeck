"use client";
import { useState } from "react";
import { useT } from "@/components/i18n";

/**
 * Copies text to the clipboard. `navigator.clipboard` only exists on HTTPS and localhost, so on a plain-HTTP origin
 * this falls back to selecting a hidden field. The field goes next to `near`: inside a modal <dialog> everything
 * outside the dialog is inert and cannot be selected.
 */
async function copyText(text: string, near: HTMLElement): Promise<boolean> {
  try {
    if (navigator.clipboard) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* permission denied: try the fallback */ }
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  (near.parentElement ?? document.body).appendChild(field);
  field.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { /* not allowed */ }
  field.remove();
  near.focus();
  return ok;
}

export function CopyButton({ text, label = "复制", className = "btn-ghost" }: { text: string; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "ok" | "failed">("idle");
  const t = useT();
  return (
    <button type="button" className={className} onClick={async (e) => {
      setState((await copyText(text, e.currentTarget)) ? "ok" : "failed");
      setTimeout(() => setState("idle"), 1500);
    }}>
      {state === "ok" ? t("已复制") : state === "failed" ? t("复制失败，请手动复制") : t(label)}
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
