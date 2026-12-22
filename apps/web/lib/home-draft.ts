import { isThemeSlug } from "@webdeck/deck";
import type { DeckKind } from "@/lib/kinds";

/**
 * What an employee has entered on /home and not yet made a project from. Kept in localStorage, one entry per account.
 * A browser cannot keep the files themselves, so only their names are here, to say which ones to add again.
 */
export type HomeDraft = { text: string; kind: DeckKind; theme: string | null; files: string[] };

const keyOf = (userId: string) => `webdeck:home-draft:${userId}`;

export function readHomeDraft(store: Pick<Storage, "getItem">, userId: string): HomeDraft | null {
  const raw = store.getItem(keyOf(userId));
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof HomeDraft, unknown>> | null;
    if (typeof v?.text !== "string") return null;
    return {
      text: v.text,
      kind: v.kind === "page" ? "page" : "slides",
      theme: isThemeSlug(v.theme) ? v.theme : null,
      files: Array.isArray(v.files) ? v.files.filter((f) => typeof f === "string") : [],
    };
  } catch {
    return null;
  }
}

/** Saves the draft. One with neither text nor files is removed: the employee emptied it. */
export function saveHomeDraft(store: Pick<Storage, "setItem" | "removeItem">, userId: string, draft: HomeDraft): void {
  if (!draft.text.trim() && !draft.files.length) store.removeItem(keyOf(userId));
  else store.setItem(keyOf(userId), JSON.stringify(draft));
}

export function clearHomeDraft(store: Pick<Storage, "removeItem">, userId: string): void {
  store.removeItem(keyOf(userId));
}
