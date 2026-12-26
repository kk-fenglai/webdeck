"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useLang, useT } from "@/components/i18n";
import { Dialog } from "@/components/studio/dialog";
import { isSiteProblem, sentence, type Message } from "@/lib/i18n/errors";

/**
 * Opens when a request sent from this studio failed because of the site itself. `error` is that failure and is set by
 * sending alone, so a reload opens nothing. The request stays in the conversation, with its retry; closing leads to `box`.
 */
export function SiteProblem({ error, box }: { error: Message | null; box: RefObject<HTMLTextAreaElement | null> }) {
  const t = useT();
  const { lang } = useLang();
  const [closed, setClosed] = useState<Message | null>(null);
  const open = isSiteProblem(error) && error !== closed;
  const was = useRef(false);
  // after the window has closed, and given the focus back to what had it before
  useEffect(() => {
    if (was.current && !open) box.current?.focus();
    was.current = open;
  }, [open, box]);
  const close = () => setClosed(error);
  return (
    <Dialog open={open} onClose={close} title={t("提示")}>
      {error && <p className="px-5 pt-5 text-base">{sentence(lang, error)}</p>}
      <div className="flex justify-end p-5"><button type="button" className="btn-primary" onClick={close}>{t("知道了")}</button></div>
    </Dialog>
  );
}
