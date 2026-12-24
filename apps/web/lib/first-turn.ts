import { askedTitle } from "@/lib/asked-title";
import { readMessage, type Message } from "@/lib/i18n/errors";

/**
 * The composer's sentence and uploaded files, handed to the studio and sent as its first chat turn. failed are the files
 * that could not be read, with the reason, which the studio shows and does not send; one with an id is stored with the
 * project all the same. Kept in localStorage, per account as the home draft is: the turn may wait there for an answer, and
 * closing the tab must not lose what was written.
 */
export type FirstTurn = { message: string; attachments: { id: string; name: string }[]; failed: { id?: string; name: string; reason: Message }[] };

export function firstTurnKey(userId: string, deckId: string): string {
  return `webdeck:first:${userId}:${deckId}`;
}

export function saveFirstTurn(store: Pick<Storage, "setItem">, userId: string, deckId: string, turn: Omit<FirstTurn, "failed"> & Partial<FirstTurn>): void {
  const message = turn.message.trim();
  if (!message) return;
  store.setItem(firstTurnKey(userId, deckId), JSON.stringify({ message, attachments: turn.attachments, failed: turn.failed ?? [] }));
}

export function dropFirstTurn(store: Pick<Storage, "removeItem">, userId: string, deckId: string): void {
  store.removeItem(firstTurnKey(userId, deckId));
}

/** Reads the turn and leaves it there; dropFirstTurn removes it once it is sent, so a reload does not send it again. */
export function readFirstTurn(store: Pick<Storage, "getItem">, userId: string, deckId: string): FirstTurn | null {
  const raw = store.getItem(firstTurnKey(userId, deckId));
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object") return null;
    const { message, attachments, failed } = v as Record<string, unknown>;
    if (typeof message !== "string" || !message.trim()) return null;
    const files = Array.isArray(attachments)
      ? attachments.filter((a): a is { id: string; name: string } => !!a && typeof a.id === "string" && typeof a.name === "string").map((a) => ({ id: a.id, name: a.name }))
      : [];
    const lost = Array.isArray(failed)
      ? failed.filter((f): f is { id?: unknown; name: string; reason: unknown } => !!f && typeof f.name === "string").map((f) => ({ ...(typeof f.id === "string" ? { id: f.id } : {}), name: f.name, reason: readMessage(f.reason) }))
      : [];
    return { message, attachments: files, failed: lost };
  } catch {
    return null;
  }
}

const LONGEST = 40;
const oneLine = (message: string) => message.trim().replace(/\s+/g, " ");
/** One character as a reader sees it: a flag, or a sign with its accents, skin tone and joined signs. */
const SEEN = /\p{Regional_Indicator}{2}|\P{M}(?:[\p{M}\p{Emoji_Modifier}]|\u200d\P{M})*/gu;
/** The last word begun, in a script that puts spaces between words. */
const BEGUN = /[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。、；：！？]+$/u;

/** The opening words of a request, cut between characters and, where there are spaces, between words. */
function openingWords(message: string): string {
  const line = oneLine(message);
  let head = "";
  for (const [c] of line.matchAll(SEEN)) {
    if (head.length + c.length > LONGEST) break;
    head += c;
  }
  const inWord = /[\p{L}\p{N}]$/u.test(head) && /^[\p{L}\p{N}]/u.test(line.slice(head.length));
  return ((inWord && BEGUN.test(line.slice(head.length)[0]) && head.replace(BEGUN, "").trim()) || head).trim();
}
/** Whether a page's name is the opening words of a request. Pages made before 2026-12-23 were named by a plain cut at 40. */
const isOpening = (name: string, message: string) => name === openingWords(message) || name === oneLine(message).slice(0, LONGEST).trim();

/** What a page started from this request is called: the title it asks for, or else its opening words until there is a cover title. */
export const provisionalTitle = (message: string) => askedTitle(message) ?? openingWords(message);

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
 * `messages` are the requests made for the page, oldest first. A title they ask for is the page's name, and only another
 * one they ask for replaces it. A name taken from the opening words of one of them, or from the page's title, follows
 * the title. A name the author typed stays.
 */
export function followTitle(current: string, before: string | null, after: string | null, messages: string[] = []): string | null {
  const asked = messages.map(askedTitle).filter((t) => t !== null);
  const next = asked.includes(current) ? (after !== before && after !== null && asked.includes(after) ? after : current)
    : messages.some((m) => isOpening(current, m)) ? asked.at(-1) ?? after
    : before === current ? after
    : current;
  return next === current ? null : next;
}

/**
 * The page's new name after its Markdown went from `before` to `after`, or null to keep `current`: followTitle
 * with the cover as the page's title.
 */
export function nextTitle(current: string, before: string, after: string, messages: string[] = []): string | null {
  return followTitle(current, coverTitle(before), coverTitle(after), messages);
}
