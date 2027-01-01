"use client";
import { useLang } from "@/components/i18n";
import { sentenceParts, type Message } from "@/lib/i18n/errors";

/** A reason with its links. They open beside the page, which may hold files that were chosen and not sent yet. */
export function Said({ message }: { message: Message }) {
  const { lang } = useLang();
  return <>{sentenceParts(lang, message).map(({ words, href }, i) => (href ? <a key={i} href={href} target="_blank" rel="noopener" className="link">{words}</a> : words))}</>;
}
