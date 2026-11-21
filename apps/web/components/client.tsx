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
