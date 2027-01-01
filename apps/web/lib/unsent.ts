import { readMessage } from "./i18n/errors";
import type { Unsaved } from "./pages/text-edits";

/**
 * What someone entered in a studio that the server does not have yet, kept in this tab: it survives a reload, going back
 * and a crashed page, and is gone with the tab. One entry per account, project and purpose, so purposes never meet.
 */
export type Purpose = "slides-text" | "page-text" | "request";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type TabStore = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

const keyOf = (userId: string, deckId: string, purpose: Purpose) => `webdeck:unsent:${userId}:${deckId}:${purpose}`;
const entryKeyOf = (userId: string, deckId: string, purpose: Purpose, id: string) => `${keyOf(userId, deckId, purpose)}:${id}`;

/** Keeps `value`, or forgets the entry when it is null. False when this browser has no room for it. */
export function keepUnsent(store: () => Store, userId: string, deckId: string, purpose: Purpose, value: unknown): boolean {
  if (!userId || !deckId) return false;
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

/**
 * Writes one unsent entry under its own id.
 * With `onlyIfPresent`, updates only if the key still exists so another tab's deletion is never undone.
 * Never overwrites an existing entry whose stored `text` differs from `expectedText`, so unseen words from another tab are never lost.
 */
export function keepUnsentEntry(store: () => Store, userId: string, deckId: string, purpose: Purpose, id: string, value: unknown, onlyIfPresent = false, expectedText?: string): boolean {
  if (!userId || !deckId || !id) return false;
  const key = entryKeyOf(userId, deckId, purpose, id);
  try {
    const s = store();
    const existing = s.getItem(key);
    if (onlyIfPresent && existing === null) return true;
    if (existing !== null) {
      const nextText = typeof (value as { text?: unknown } | null)?.text === "string" ? (value as { text: string }).text : undefined;
      try {
        const parsed = JSON.parse(existing) as { text?: unknown } | null;
        if (parsed && typeof parsed.text === "string" && nextText !== undefined && parsed.text !== nextText) {
          if (expectedText === undefined || parsed.text !== expectedText) return false;
        }
      } catch { /* unreadable entry can be replaced */ }
    }
    s.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Removes one unsent entry by its id. With `ifText`, leaves the entry alone if another tab has already written newer text under that id. */
export function dropUnsentEntry(store: () => Store, userId: string, deckId: string, purpose: Purpose, id: string, ifText?: string) {
  if (!userId || !deckId || !id) return;
  const key = entryKeyOf(userId, deckId, purpose, id);
  try {
    const s = store();
    if (ifText !== undefined) {
      const raw = s.getItem(key);
      if (raw === null) return;
      try {
        const parsed = JSON.parse(raw) as { text?: unknown } | null;
        if (parsed && typeof parsed.text === "string" && parsed.text !== ifText) return;
      } catch { /* unreadable entry can be removed */ }
    }
    s.removeItem(key);
  } catch { /* storage is off */ }
}

/** Reads every unsent entry for this account, project and purpose from a shared store, deduplicated by id, without deleting anything. */
export function readUnsentEntries<T extends { id: string }>(store: () => TabStore, userId: string, deckId: string, purpose: Purpose, read: (value: unknown, fallbackId?: string) => T | null): T[] {
  if (!userId || !deckId) return [];
  const prefix = `${keyOf(userId, deckId, purpose)}:`, seen = new Set<string>(), out: T[] = [];
  try {
    const s = store();
    const keys: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k?.startsWith(prefix)) keys.push(k);
    }
    for (const k of keys) {
      try {
        const raw = s.getItem(k);
        if (raw === null) continue;
        const entry = read(JSON.parse(raw), k.slice(prefix.length));
        if (!entry || seen.has(entry.id)) continue;
        seen.add(entry.id);
        out.push(entry);
      } catch { /* leave unreadable entry untouched */ }
    }
  } catch { /* storage is off */ }
  return out;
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

/** One unsaved word change of a free page. */
export function readUnsentWord(value: unknown, fallbackId?: string): Unsaved | null {
  const v = value as Partial<Unsaved> | null;
  if (!v || typeof v.run !== "number" || !Number.isInteger(v.run) || !Array.isArray(v.siblings) || !v.siblings.every(Number.isInteger) || typeof v.was !== "string" || typeof v.text !== "string") return null;
  const id = typeof v.id === "string" && v.id ? v.id : fallbackId || "";
  if (!id) return null;
  // without a version, as older entries are, `run` counts for nothing
  return {
    id,
    version: typeof v.version === "string" ? v.version : null,
    run: v.run,
    siblings: v.siblings,
    was: v.was,
    text: v.text,
    why: readMessage(v.why),
    before: typeof v.before === "string" ? v.before : undefined,
    ...(v.gone === true ? { gone: true } : {}),
  };
}

/** Words of a free page the server does not have. */
export function readUnsentWords(value: unknown): Unsaved[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((v, i) => {
    const word = readUnsentWord(v, `legacy-${i}`);
    return word ? [word] : [];
  });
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
