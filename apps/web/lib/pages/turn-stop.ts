// Coordinates stopping a running AI turn across both the local process (instant) and other server instances (DB lock poll).
import { lockHeld } from "./lock";

type Entry = { userId: string; token: number; abort: () => void };

declare global {
  var __webdeck_turn_stops: Map<string, Set<Entry>> | undefined;
}

const registry = () => (globalThis.__webdeck_turn_stops ??= new Map<string, Set<Entry>>());

/** Aborts any turn of `userId` on `deckId` (and matching `token`, when given) running in this server process. */
export function abortLocalTurns(deckId: string, userId: string, token?: Date): void {
  const entries = registry().get(deckId);
  if (!entries) return;
  const tokenMs = token?.getTime();
  for (const entry of [...entries]) {
    if (entry.userId === userId && (tokenMs === undefined || entry.token === tokenMs)) entry.abort();
  }
}

/** Aborts every turn of `userId` across all decks running in this server process (e.g. when an account is suspended). */
export function abortUserLocalTurns(userId: string): void {
  for (const entries of [...registry().values()]) {
    for (const entry of [...entries]) {
      if (entry.userId === userId) entry.abort();
    }
  }
}

const DEFAULT_POLL_MS = 1_000;

/**
 * Watches for a stop signal on a running turn: aborts immediately when `abortLocalTurns` is called in this process,
 * or within `pollMs` when another server instance clears or replaces the deck's lock in Postgres.
 */
export function watchTurnStop(o: {
  deckId: string;
  userId: string;
  token: Date;
  pollMs?: number;
  check?: () => Promise<boolean>;
}): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const stop = () => {
    if (!controller.signal.aborted) controller.abort(new DOMException("Stopped", "AbortError"));
  };
  const entry: Entry = { userId: o.userId, token: o.token.getTime(), abort: stop };
  const map = registry();
  let set = map.get(o.deckId);
  if (!set) {
    set = new Set();
    map.set(o.deckId, set);
  }
  set.add(entry);

  const check = o.check ?? (() => lockHeld(o.deckId, o.userId, o.token));
  let inFlight = false;
  let disposed = false;
  const timer = setInterval(() => {
    if (disposed || inFlight || controller.signal.aborted) return;
    inFlight = true;
    void check()
      .then((held) => { if (!held) stop(); })
      .catch(() => { /* transient DB read error: retry on next tick */ })
      .finally(() => { inFlight = false; });
  }, o.pollMs ?? DEFAULT_POLL_MS);
  timer.unref?.();

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearInterval(timer);
    set?.delete(entry);
    if (set?.size === 0) map.delete(o.deckId);
  };

  controller.signal.addEventListener("abort", dispose, { once: true });
  return { signal: controller.signal, dispose };
}
