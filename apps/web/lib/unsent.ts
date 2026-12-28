import { readMessage } from "./i18n/errors";
import type { Place, Unsaved } from "./pages/text-edits";

/**
 * What someone entered in a studio that the server does not have yet, kept in this tab: it survives a reload, going back
 * and a crashed page, and is gone with the tab. One entry per account, project and purpose, so purposes never meet.
 */
export type Purpose = "slides-text" | "page-text" | "request";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const keyOf = (userId: string, deckId: string, purpose: Purpose) => `webdeck:unsent:${userId}:${deckId}:${purpose}`;

/** Keeps `value`, or forgets the entry when it is null. False when this browser has no room for it. */
export function keepUnsent(store: () => Store, userId: string, deckId: string, purpose: Purpose, value: unknown): boolean {
  const key = keyOf(userId, deckId, purpose);
  try {
    if (value === null) store().removeItem(key); else store().setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // an older entry must not come back in place of what did not fit
    try { store().removeItem(key); } catch { /* storage is off */ }
    return false;
  }
}

/** The entry as `read` understands it; null when there is none or it makes no sense. */
export function readUnsent<T>(store: () => Store, userId: string, deckId: string, purpose: Purpose, read: (value: unknown) => T | null): T | null {
  try {
    const raw = store().getItem(keyOf(userId, deckId, purpose));
    return raw === null ? null : read(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Slides text the server does not have, with the text it was typed over. */
export type UnsentText = {
  text: string; base: string; mark: string; changedAt: string;
  /** What was sent without an answer: when the server turns out to have one of these, it is this person's own. */
  sent: string[];
};

export function readUnsentText(value: unknown): UnsentText | null {
  const v = value as Partial<UnsentText> | null;
  if (!v || typeof v.text !== "string" || typeof v.base !== "string" || typeof v.mark !== "string" || typeof v.changedAt !== "string") return null;
  return { text: v.text, base: v.base, mark: v.mark, changedAt: v.changedAt, sent: Array.isArray(v.sent) ? v.sent.filter((s) => typeof s === "string") : [] };
}

const isPlace = (v: unknown): v is Place => {
  const p = v as Partial<Place> | null | undefined, side = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((t) => t === null || typeof t === "string");
  return !!p && typeof p.once === "boolean" && side(p.before) && side(p.after) && typeof p.of === "number";
};
/** Words of a free page the server does not have. */
export function readUnsentWords(value: unknown): Unsaved[] | null {
  if (!Array.isArray(value)) return null;
  const words = (value as Partial<Unsaved>[]).filter((v): v is Unsaved => !!v && Number.isInteger(v.run) && Array.isArray(v.siblings) && v.siblings.every(Number.isInteger) && typeof v.was === "string" && typeof v.text === "string");
  // without a version, as older entries are, `run` counts for nothing
  return words.map(({ version, run, siblings, was, text, why, place, reads }) => ({
    version: typeof version === "string" ? version : null, run, siblings, was, text, why: readMessage(why),
    place: isPlace(place) ? place : undefined, reads: typeof reads === "string" ? reads : undefined,
  }));
}

/** A request on its way: `after` is the last message the server had before it, `files` the ids it was sent with. */
export type SentRequest = { message: string; after: string | null; files: string[] };
/**
 * What is in the composer and what the server has not confirmed. Of the files beside it, the ids of those it had already
 * (`there`), and the names of those still uploading (`coming`).
 */
export type UnsentRequest = { text: string; sent: SentRequest[]; there: string[]; coming: string[] };

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);
export function readUnsentRequest(value: unknown): UnsentRequest | null {
  const v = value as Partial<UnsentRequest> | null;
  if (!v || typeof v.text !== "string") return null;
  const sent = (Array.isArray(v.sent) ? v.sent as Partial<SentRequest>[] : []).flatMap((s) => (typeof s?.message === "string" ? [{ message: s.message, after: typeof s.after === "string" ? s.after : null, files: strings(s.files) }] : []));
  return { text: v.text, sent, there: strings(v.there), coming: strings(v.coming) };
}

/** Whether the server has the request after all: its words, sent by hand before, may stand further up. */
export function arrived(messages: { id: string; role: "user" | "assistant"; content: string }[], { message, after }: SentRequest): boolean {
  const last = messages.findIndex((m) => m.id === after);
  if (after !== null && last < 0) return false;
  return messages.slice(last + 1).some((m) => m.role === "user" && m.content === message);
}
