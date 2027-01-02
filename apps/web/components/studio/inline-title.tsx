"use client";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { useLang, useT } from "@/components/i18n";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { msg, sentence, type Message } from "@/lib/i18n/errors";
import { prepareRename, TITLE_MAX_LENGTH } from "@/lib/ui/inline-title";

export function InlineTitle({ title, onRename }: { title: string; onRename: (edits: Edits) => Promise<FormSaved> }) {
  const t = useT();
  const { lang } = useLang();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Message | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const skipBlur = useRef(false);
  const submitting = useRef(false);

  useEffect(() => {
    if (!editing) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [editing]);

  function start() {
    setDraft(title);
    setError(null);
    skipBlur.current = false;
    setEditing(true);
  }

  function cancel() {
    skipBlur.current = true;
    setDraft(title);
    setError(null);
    setEditing(false);
  }

  async function commit() {
    if (submitting.current) return;
    const plan = prepareRename(title, draft);
    if (plan.kind !== "save") {
      setDraft(title);
      setError(null);
      setEditing(false);
      return;
    }
    submitting.current = true;
    setSaving(true);
    setError(null);
    try {
      const r = await onRename(plan.edits).catch((e): FormSaved => {
        unstable_rethrow(e);
        return { ok: false, error: msg(unstable_isUnrecognizedActionError(e) ? "form.outdated" : "form.unanswered") };
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setEditing(false);
      setError(null);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      skipBlur.current = true;
      void commit().finally(() => { skipBlur.current = false; });
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
  }

  function onBlur() {
    if (skipBlur.current || submitting.current || error) {
      skipBlur.current = false;
      return;
    }
    void commit();
  }

  if (!editing) {
    return (
      <h1 className="-mx-1.5 min-w-0 max-w-full text-sm font-semibold">
        <button
          type="button"
          onClick={start}
          aria-label={t("重命名：{title}", { title })}
          title={t("点击重命名")}
          className="block max-w-full cursor-pointer truncate rounded px-1.5 py-0.5 text-left hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-text"
        >
          {title}
        </button>
      </h1>
    );
  }

  return (
    <div className="relative min-w-0 flex-1 max-w-[360px]">
      <input
        ref={inputRef}
        type="text"
        value={draft}
        readOnly={saving}
        aria-busy={saving || undefined}
        maxLength={TITLE_MAX_LENGTH}
        aria-label={t("标题")}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        className="h-8 w-full rounded-lg border border-line-strong bg-background px-2 text-sm font-semibold text-text outline-none read-only:opacity-60"
      />
      {error && (
        <p role="alert" className="note-warn absolute left-0 top-full z-30 mt-1 w-max max-w-[min(20rem,80vw)] border border-line-strong bg-background shadow-md">
          {sentence(lang, error)}
        </p>
      )}
    </div>
  );
}
