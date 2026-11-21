/** The composer's sentence and uploaded files, handed to the studio through sessionStorage and sent as its first chat turn. */
export type FirstTurn = { message: string; attachments: { id: string; name: string }[] };

export function firstTurnKey(deckId: string): string {
  return `webdeck:first:${deckId}`;
}

export function saveFirstTurn(store: Pick<Storage, "setItem">, deckId: string, turn: FirstTurn): void {
  const message = turn.message.trim();
  if (!message) return;
  store.setItem(firstTurnKey(deckId), JSON.stringify({ message, attachments: turn.attachments }));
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
    const { message, attachments } = v as Record<string, unknown>;
    if (typeof message !== "string" || !message.trim()) return null;
    const files = Array.isArray(attachments)
      ? attachments.filter((a): a is { id: string; name: string } => !!a && typeof a.id === "string" && typeof a.name === "string").map((a) => ({ id: a.id, name: a.name }))
      : [];
    return { message, attachments: files };
  } catch {
    return null;
  }
}
