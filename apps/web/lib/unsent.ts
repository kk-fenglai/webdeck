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
const tabKeyOf = (userId: string, deckId: string, purpose: Purpose, tabId: string) => `${keyOf(userId, deckId, purpose)}:${tabId}`;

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

/** Keeps one tab's entry in a shared store (such as localStorage) without overwriting other open tabs. */
export function keepTabUnsent(store: () => Store, userId: string, deckId: string, purpose: Purpose, tabId: string, value: unknown): boolean {
  if (!userId || !deckId || !tabId) return false;
  const key = tabKeyOf(userId, deckId, purpose, tabId);
  try {
    if (value === null) store().removeItem(key); else store().setItem(key, JSON.stringify(value));
    return true;
  } catch {
    try { store().removeItem(key); } catch { /* storage is off */ }
    return false;
  }
}

/** Reads every tab's entries for this account, project and purpose from a shared store (never another account's). */
export function readTabUnsent<T>(store: () => TabStore, userId: string, deckId: string, purpose: Purpose, read: (value: unknown) => T | null): { keys: string[]; entries: T[] } {
  if (!userId || !deckId) return { keys: [], entries: [] };
  const base = keyOf(userId, deckId, purpose), prefix = `${base}:`, keys: string[] = [], entries: T[] = [];
  try {
    const s = store();
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k === base || k?.startsWith(prefix)) keys.push(k);
    }
    for (const k of keys) {
      try {
        const raw = s.getItem(k);
        if (raw === null) continue;
        const parsed = read(JSON.parse(raw));
        if (parsed !== null) entries.push(parsed);
      } catch { /* ignore broken entry */ }
    }
  } catch { /* storage is off */ }
  return { keys, entries };
}

/** Removes keys from a shared store, ignoring errors when storage is off. */
export function dropTabKeys(store: () => Pick<Storage, "removeItem">, keys: readonly string[]) {
  if (!keys.length) return;
  try {
    const s = store();
    for (const k of keys) s.removeItem(k);
  } catch { /* storage is off */ }
}

/** Stable identifier for this browser tab (reused across reloads, fresh in a new tab). */
export function pageTabId(): string {
  const fresh = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  try {
    const existing = sessionStorage.getItem("webdeck:tab-id");
    if (existing) return existing;
    const id = fresh();
    sessionStorage.setItem("webdeck:tab-id", id);
    return id;
  } catch {
    return fresh();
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

/** Words of a free page the server does not have. */
export function readUnsentWords(value: unknown): Unsaved[] | null {
  if (!Array.isArray(value)) return null;
  const words = (value as Partial<Unsaved>[]).filter((v): v is Unsaved => !!v && Number.isInteger(v.run) && Array.isArray(v.siblings) && v.siblings.every(Number.isInteger) && typeof v.was === "string" && typeof v.text === "string");
  // without a version, as older entries are, `run` counts for nothing
  return words.map(({ version, run, siblings, was, text, why, before, shape, raw, group, unique }) => ({
    version: typeof version === "string" ? version : null, run, siblings, was, text, why: readMessage(why),
    before: typeof before === "string" ? before : undefined,
    ...(typeof shape === "string" ? { shape } : {}),
    ...(typeof raw === "string" ? { raw } : {}),
    ...(typeof group === "string" ? { group } : {}),
    ...(typeof unique === "boolean" ? { unique } : {}),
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
