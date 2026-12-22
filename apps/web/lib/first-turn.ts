import { readMessage, type Message } from "@/lib/i18n/errors";

/**
 * The composer's sentence and uploaded files, handed to the studio through sessionStorage and sent as its first chat
 * turn. failed are the files that could not be read, with the reason, which the studio shows and does not send.
 */
export type FirstTurn = { message: string; attachments: { id: string; name: string }[]; failed: { name: string; reason: Message }[] };

export function firstTurnKey(deckId: string): string {
  return `webdeck:first:${deckId}`;
}

export function saveFirstTurn(store: Pick<Storage, "setItem">, deckId: string, turn: Omit<FirstTurn, "failed"> & Partial<FirstTurn>): void {
  const message = turn.message.trim();
  if (!message) return;
  store.setItem(firstTurnKey(deckId), JSON.stringify({ message, attachments: turn.attachments, failed: turn.failed ?? [] }));
}

/** Reads the turn once and removes it, so a reload does not send it again. */
export function takeFirstTurn(store: Pick<Storage, "getItem" | "removeItem">, deckId: string): FirstTurn | null {
  const key = firstTurnKey(deckId);
  const raw = store.getItem(key);
  if (raw === null) return null;
  store.removeItem(key);
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object") return null;
    const { message, attachments, failed } = v as Record<string, unknown>;
    if (typeof message !== "string" || !message.trim()) return null;
    const files = Array.isArray(attachments)
      ? attachments.filter((a): a is { id: string; name: string } => !!a && typeof a.id === "string" && typeof a.name === "string").map((a) => ({ id: a.id, name: a.name }))
      : [];
    const lost = Array.isArray(failed)
      ? failed.filter((f): f is { name: string; reason: unknown } => !!f && typeof f.name === "string").map((f) => ({ name: f.name, reason: readMessage(f.reason) }))
      : [];
    return { message, attachments: files, failed: lost };
  } catch {
    return null;
  }
}

/** A page started from one sentence is named after it until it has a cover title. */
export const provisionalTitle = (message: string) => message.trim().replace(/\s+/g, " ").slice(0, 40).trim();

/** The language a new page starts in, guessed from the sentence that starts it; once written, its content decides (contentLang). */
export function pageLang(text: string): "zh-CN" | "en" {
  return /[\u3400-\u9fff]/.test(text) ? "zh-CN" : "en";
}

/** The first heading as plain text: what a page is named after. Null when it names nothing yet, or holds a number that only shows once rendered. */
export function coverTitle(markdown: string): string | null {
  const heading = markdown.match(/^#{1,2}\s+(.+?)\s*$/m)?.[1];
  // "[[To confirm: company name]]" is not a name, and "报价 {{v:total}}" without its value is half of one
  if (!heading || heading.includes("[[") || heading.includes("{{")) return null;
  const text = heading.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|~~|`/g, "").replace(/\\([\\`*_~[\]<>#&])/g, "$1");
  return text.trim().slice(0, 120).trim() || null;
}

/**
 * The new name of a page whose own title went from `before` to `after` (null: it has none), or null to keep `current`.
 * A name taken from the sentence that started the page (one of `messages`) or from its title follows the title; a name
 * the author chose stays.
 */
export function followTitle(current: string, before: string | null, after: string | null, messages: string[] = []): string | null {
  if (before !== current && !messages.some((m) => provisionalTitle(m) === current)) return null;
  return after === current ? null : after;
}

/**
 * The page's new name after its Markdown went from `before` to `after`, or null to keep `current`: followTitle
 * with the cover as the page's title.
 */
export function nextTitle(current: string, before: string, after: string, messages: string[] = []): string | null {
  return followTitle(current, coverTitle(before), coverTitle(after), messages);
}
