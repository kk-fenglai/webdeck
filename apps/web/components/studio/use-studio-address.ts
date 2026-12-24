"use client";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { errorInUrl } from "@/lib/i18n/errors";
import { resolveStudioQuery, withoutAsked, type DialogKey, type StudioKind } from "@/lib/studio-kinds";

const read = (kind: StudioKind, search: string) => {
  const query = Object.fromEntries(new URLSearchParams(search));
  return { ...resolveStudioQuery(kind, query), error: errorInUrl(query.error) };
};

/**
 * The window open in a studio, and what the page's address asks for: a panel, a window, a notice, why a form was refused.
 * The address says it once. A notice leaves it as soon as it is shown and a window when it is closed, in place, so that
 * neither loading the page again nor going back brings them up.
 */
export function useStudioAddress(kind: StudioKind) {
  // the address itself: the page the router keeps for the Back button still has the query it was read with
  const search = useSearchParams().toString();
  const [asked, setAsked] = useState(() => read(kind, search));
  const [dialog, setOpen] = useState<DialogKey | null>(asked.dialog);
  const [seen, setSeen] = useState(search);
  /** An address this hook wrote and has not read back yet: it asks for nothing new. */
  const [written, setWritten] = useState<string | null>(null);
  if (search !== seen) {
    setSeen(search);
    setWritten(null);
    if (search !== written) {
      const next = read(kind, search);
      setAsked(next);
      setOpen(next.dialog);
    }
  }

  const clean = useCallback((closed: boolean) => {
    const { pathname, search: now, hash } = window.location;
    const next = withoutAsked(kind, now, closed);
    if (next === null) return;
    setWritten(next);
    window.history.replaceState(null, "", `${pathname}${next && `?${next}`}${hash}`);
  }, [kind]);
  // On a timer: the router takes over replaceState in an effect of its own, which on the first load runs after this one.
  useEffect(() => {
    const timer = setTimeout(() => clean(false), 0);
    return () => clearTimeout(timer);
  }, [search, clean]);

  const setDialog = (next: DialogKey | null) => {
    setOpen(next);
    setAsked((a) => ({ ...a, error: null, notice: next ? null : a.notice }));
    if (!next) clean(true);
  };
  return { panel: asked.panel, notice: asked.notice, refused: asked.error, dialog, setDialog };
}
