"use client";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { useLang, useT } from "@/components/i18n";
import { intoView, useReady } from "@/components/save-form";
import type { Fields } from "@/lib/form-edits";
import { msg, sentence, type Message } from "@/lib/i18n/errors";
import { addTerm, type TermSaved } from "./actions";

/** Adds a glossary term. When it is there already, its translations are shown before anything replaces them. */
export function TermForm({ space, children }: { space: string; children: ReactNode }) {
  const t = useT();
  const { lang } = useLang();
  const ready = useReady();
  const form = useRef<HTMLFormElement>(null);
  const [saving, start] = useTransition();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<Message | null>(null);
  const [known, setKnown] = useState<Fields | null>(null);

  const add = (seen?: Fields) => start(async () => {
    const { term = "", ...filled } = Object.fromEntries([...new FormData(form.current!)].map(([k, v]) => [k, String(v)]));
    const r = await addTerm(space, term, filled, seen).catch((e): TermSaved => {
      unstable_rethrow(e);
      return { ok: false, error: msg(unstable_isUnrecognizedActionError(e) ? "form.outdated" : "form.unanswered") };
    });
    setDone(r.ok);
    setError(r.ok ? null : r.error);
    setKnown(r.ok ? null : r.known ?? null);
    // the next term may be there already, so only what was saved goes
    if (r.ok) for (const input of form.current?.querySelectorAll("input") ?? []) if (input.value === (input.name === "term" ? term : filled[input.name])) input.value = "";
  });
  const forget = () => { setError(null); setKnown(null); };
  const entry = known && Object.entries(known).filter(([name, v]) => name !== "note" && v).map(([name, v]) => `${name.slice(2)}: ${v}`).join(" · ");

  return (
    <form ref={form} className="card space-y-4" onSubmit={(e) => { e.preventDefault(); if (!saving) add(); }}
      // the entry on screen belongs to the term that was sent
      onChange={(e) => { setDone(false); if ((e.target as unknown as HTMLInputElement).name === "term") forget(); }}>
      {children}
      <button className="btn-primary" type="submit" disabled={saving || !ready} aria-busy={saving}>{t(saving ? "保存中…" : "保存")}</button>
      {error && (
        <div ref={intoView} role="alert" className="note-warn space-y-3">
          <p>{sentence(lang, error)}</p>
          {known && <>
            <p className="font-normal wrap-anywhere">{t("原来的译法：{entry}", { entry: entry || t("各语言原样保留") })}{known.note && ` · ${known.note}`}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={saving} className="btn-ghost h-8 px-3" onClick={() => add(known)}>{t("用我填的")}</button>
              <button type="button" disabled={saving} className="btn-ghost h-8 px-3" onClick={() => { form.current?.reset(); forget(); }}>{t("保留原来的")}</button>
            </div>
            <p className="text-xs font-normal text-muted">{t("用你填的，只会换掉你填了的那几栏，其余保持原样。")}</p>
          </>}
        </div>
      )}
      {done && <p ref={intoView} role="status" className="note">{t("已保存。")}</p>}
    </form>
  );
}
