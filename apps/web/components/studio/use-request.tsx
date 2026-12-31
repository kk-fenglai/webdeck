"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import type { Sources } from "@/components/studio/sources";
import { arrived, keepUnsent, readUnsent, readUnsentRequest, type SentRequest } from "@/lib/unsent";

const noSubscribe = () => () => {};
const NONE = { there: [] as string[], coming: [] as string[] };
const both = (first: string, then: string) => [first, then].filter((s) => s.trim()).join("\n\n");

/**
 * The words in a studio's composer. Until the server has them they are also kept in this tab: while they are typed, while
 * they are on their way, and when they were refused. The browser cannot keep the files beside them; `left` says after a
 * reload what became of those.
 */
export function useRequest({ deckId, userId, canEdit, messages, sources }: {
  deckId: string; userId: string; canEdit: boolean;
  messages: { id: string; role: "user" | "assistant"; content: string }[];
  sources: Pick<Sources, "attachments" | "files">;
}) {
  const [text, setText] = useState("");
  const [sent, setSent] = useState<SentRequest[]>([]);
  const [left, setLeft] = useState(NONE);
  const [restored, setRestored] = useState(false);

  // The server cannot see what is kept, so it is read in the render after hydration, whose own render has to match the server's.
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  if (hydrated && !restored) {
    setRestored(true);
    const kept = canEdit ? readUnsent(() => sessionStorage, userId, deckId, "request", readUnsentRequest) : null;
    if (kept) {
      const lost = kept.sent.filter((s) => !arrived(messages, s));
      setText(lost.reduceRight((rest, s) => both(s.message, rest), kept.text));
      setLeft({ there: [...new Set([...kept.there, ...lost.flatMap((s) => s.files)])], coming: kept.coming });
    }
  }

  const { attachments, files } = sources;
  /** Keys of the uploads on their way when the page was last being left: Firefox and Safari break those off, and tell this page before it goes. */
  const cut = useRef<string[]>([]);
  useEffect(() => {
    const onLeave = () => { cut.current = attachments.filter((a) => a.status === "uploading").map((a) => a.key); };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [attachments]);
  useEffect(() => {
    if (!restored || !canEdit) return;
    const there = [...left.there, ...attachments.flatMap((a) => (a.status === "ready" && a.id ? [a.id] : []))];
    const coming = [...left.coming, ...attachments.filter((a) => a.status === "uploading" || (a.status === "failed" && cut.current.includes(a.key))).map((a) => a.name)];
    const nothing = !text.trim() && !sent.length && !there.length && !coming.length;
    keepUnsent(() => sessionStorage, userId, deckId, "request", nothing ? null : { text, sent, there, coming });
  }, [restored, canEdit, userId, deckId, text, sent, left, attachments]);

  const change = (next: string) => {
    setText(next);
    if (!next) setLeft(NONE);
  };
  const forget = (message: string) => setSent((all) => all.filter((s) => s.message !== message));
  return {
    text, setText: change,
    left: { there: left.there.flatMap((id) => files[id] ?? []), coming: left.coming },
    dismiss: () => setLeft(NONE),
    /** The request goes out: it is kept until the server says it has it. */
    sending: (message: string, given: { id: string }[]) => {
      const after = messages.findLast((m) => !m.id.startsWith("local-"))?.id ?? null;
      setSent((all) => [...all.filter((s) => s.message !== message), { message, after, files: given.map((f) => f.id) }]);
    },
    arrived: forget,
    /** The request was not taken: it is in the box again, before what was typed since. */
    back: (message: string) => {
      forget(message);
      // as a paragraph of its own: the same words may be part of another sentence there
      setText((now) => (`\n\n${now}\n\n`.includes(`\n\n${message}\n\n`) ? now : both(message, now)));
    },
    /** A stopped turn's prompt goes back into the box only when the user has not typed something else meanwhile. */
    restoreIfEmpty: (message: string) => {
      forget(message);
      setText((now) => (now.trim() ? now : message));
    },
    /** The request that was put back goes out after all; what was typed after it stays. */
    take: (message: string) => setText((now) => (now === message ? "" : now.startsWith(`${message}\n\n`) ? now.slice(message.length + 2) : now)),
  };
}

/** After a reload: what became of the files that were in the composer. */
export function LeftFiles({ request }: { request: ReturnType<typeof useRequest> }) {
  const t = useT();
  const { lang } = useLang();
  const { there, coming } = request.left;
  if (!there.length && !coming.length) return null;
  const names = (all: string[]) => all.join(lang === "zh" ? "、" : ", ");
  return (
    <div role="status" className="note flex max-h-40 items-start gap-2 overflow-y-auto text-xs">
      <div className="flex min-w-0 flex-1 flex-col gap-1 break-words">
        {there.length > 0 && <p>{t("这些文件已经传好，在素材里，不用重新添加：{names}", { names: names(there) })}</p>}
        {coming.length > 0 && <p>{t("上次离开或刷新时，这些文件还没传完。请看看素材里有没有，没有就重新添加：{names}", { names: names(coming) })}</p>}
      </div>
      <button type="button" aria-label={t("关闭")} onClick={request.dismiss} className="-mr-2 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-hover"><X size={14} /></button>
    </div>
  );
}
