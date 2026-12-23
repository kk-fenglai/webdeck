/**
 * What someone entered in a studio that the server does not have yet, kept in this tab: it survives a reload, going back
 * and a crashed page, and is gone with the tab. One entry per account, project and purpose, so purposes never meet.
 */
export type Purpose = "slides-text" | "request";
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
