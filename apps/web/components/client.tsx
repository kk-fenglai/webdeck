"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { useT } from "@/components/i18n";
import { useReady, useSaveForm } from "@/components/save-form";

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

/** A form's submit button: off, and saying what it is doing, until the form's action has finished. */
export function SubmitButton({ children, pendingLabel, disabled, className }: { children: React.ReactNode; pendingLabel?: string; disabled?: boolean; className: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" className={className} disabled={disabled || pending} aria-busy={pending}>{pending && pendingLabel ? pendingLabel : children}</button>;
}

/** Asks before it acts; in a form it is off while the form's action runs. */
export function ConfirmButton({ children, confirm, disabled, className = "btn-danger", ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { confirm: string }) {
  const { pending } = useFormStatus();
  return (
    <button {...rest} className={className} disabled={disabled || pending} onClick={(e) => { if (!window.confirm(confirm)) e.preventDefault(); }}>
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

/**
 * The publish panel's password switch. Off publishes without a password; on shows the field, which is required unless
 * the link already has one (empty then keeps it).
 * The checkbox carries `data-pw-toggle` so the panel's "who can open it" line can follow it in CSS. It stays disabled
 * until hydrated: ticked before that, the field would not appear and the link would publish without a password.
 */
export function PasswordSwitch({ hint, placeholder }: { hint: string; placeholder?: string }) {
  const form = useSaveForm();
  const [wanted, setWanted] = useState(false);
  const ready = useReady();
  const t = useT();
  /** Stands for the password the link has; "" when it has none. */
  const kept = form.base.password;
  const typed = form.mine("password");
  const on = wanted || (typed === undefined ? !!kept : typed !== "");
  const keep = () => form.forget("password");
  return (
    <div className="space-y-3">
      <label className="flex w-fit items-center gap-2 text-sm">
        <input type="checkbox" data-pw-toggle checked={on} disabled={!ready} onChange={(e) => { setWanted(e.target.checked); if (e.target.checked) keep(); else form.set({ password: "" }); }} /> {t("设置访问密码")}
      </label>
      {on && (
        <label className="block max-w-sm">
          <span className="label mb-1 block">{t(kept ? "新密码（留空保持不变）" : "访问密码")}</span>
          <input name="password" type="text" className="input" autoComplete="off" required={!kept} autoFocus={!kept} placeholder={placeholder} value={typed ?? ""}
            // while someone is in the box it stays, also when the link loses its password elsewhere
            onFocus={() => setWanted(true)} onChange={(e) => { if (e.target.value) form.set({ password: e.target.value }); else keep(); }} />
          <span className="mt-1 block text-[12px] text-muted">{kept ? t("当前已设密码") : hint}</span>
        </label>
      )}
    </div>
  );
}
