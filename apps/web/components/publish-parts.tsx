"use client";
import { useRef, type ReactNode } from "react";
import { intoView, useSaveForm } from "@/components/save-form";
import { useLang, useT } from "@/components/i18n";
import { whoOpens, type Opens } from "@/lib/who-opens";

/** What just happened to the link, at the top of the window: the button pressed for it can be far below. */
export function Said({ className, children }: { className?: string; children: ReactNode }) {
  return <div ref={intoView} role="status" className={className}>{children}</div>;
}

/** The form's part that is folded away. Its heading says when something in it is not saved. */
export function MoreSettings({ open, unsaved, children }: { open: boolean; unsaved: boolean; children: ReactNode }) {
  const t = useT();
  const { changed } = useSaveForm();
  const box = useRef<HTMLDetailsElement>(null);
  return (
    // a browser cannot point at a field that is folded away, and would refuse to send the form without a word
    <details ref={box} open={open} onInvalidCapture={() => { box.current!.open = true; }}>
      {/* the margin keeps clear of the button that revokes the link, at the other end of this row */}
      <summary className="mr-28 w-fit cursor-pointer py-1.5 text-sm font-semibold">
        {t("更多设置")}{unsaved && changed && <span className="pill ml-2">{t("还没保存")}</span>}
      </summary>
      <div className="space-y-5 pt-4">{children}</div>
    </details>
  );
}

/** Who will be able to open the link, as the form around it is filled in. */
export function WhoWillOpen() {
  const t = useT();
  const { lang } = useLang();
  const { value } = useSaveForm();
  const opens: Opens = { password: value("password"), requireEmail: value("requireEmail"), expiresAt: value("expiresAt") };
  return <p className="text-sm text-muted">{whoOpens(opens, false, t, lang)}</p>;
}
