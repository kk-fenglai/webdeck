// Which pages have an AI turn being written right now, in this process. One process serves the site, so a page
// that is not listed here and whose last message has no reply was interrupted, not still being written.
declare global {
  var __webdeck_running: Map<string, number> | undefined;
}
const running = globalThis.__webdeck_running ?? (globalThis.__webdeck_running = new Map<string, number>());

/** Marks the page as being written until the returned function is called. Calls nest. */
export function markRunning(deckId: string): () => void {
  running.set(deckId, (running.get(deckId) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (running.get(deckId) ?? 1) - 1;
    if (left > 0) running.set(deckId, left); else running.delete(deckId);
  };
}

export const isRunning = (deckId: string) => running.has(deckId);
