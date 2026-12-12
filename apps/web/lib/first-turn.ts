/**
 * The composer's sentence and uploaded files, handed to the studio through sessionStorage and sent as its first chat
 * turn. failed are the files that could not be read, with the reason, which the studio shows and does not send.
 */
export type FirstTurn = { message: string; attachments: { id: string; name: string }[]; failed: { name: string; reason: string }[] };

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
      ? failed.filter((f): f is { name: string; reason: string } => !!f && typeof f.name === "string" && typeof f.reason === "string").map((f) => ({ name: f.name, reason: f.reason }))
      : [];
    return { message, attachments: files, failed: lost };
  } catch {
    return null;
  }
}

/** A page started from one sentence is named after it until its first draft has a cover title. */
export const provisionalTitle = (message: string) => message.trim().slice(0, 40);

/** The interface language a new page starts in. The AI itself writes in the language of the sentence. */
export function pageLang(text: string): "zh-CN" | "en" {
  return /[\u3400-\u9fff]/.test(text) ? "zh-CN" : "en";
}

/**
 * The name a page takes from its first draft: the cover's heading, when the page is still named after the sentence
 * that started it. Null when the author has named it, or the draft has no heading that names anything yet.
 */
export function titleFromFirstDraft(current: string, firstMessage: string, markdown: string): string | null {
  if (current !== provisionalTitle(firstMessage)) return null;
  const heading = markdown.match(/^#{1,2}\s+(.+?)\s*$/m)?.[1];
  // a cover that is still a placeholder ("[[To confirm: company name]]") is not a name
  if (!heading || heading.includes("[[")) return null;
  return heading.replace(/\*\*|\{\{[^}]*\}\}/g, "").trim().slice(0, 120) || null;
}
