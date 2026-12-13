// What a connector token may ask for, and how fast. Pure: the clock is passed in.
import { MAX_SOURCE_CHARS } from "../slides/source-text";

/** Calls a token may make in a minute; a runaway loop stops here. */
export const CALLS_PER_MINUTE = 60;
/** Pages a token may have WebDeck's model write in an hour. */
export const GENERATIONS_PER_HOUR = 20;
/** Files and URLs one generation takes, together: what the home composer takes. */
export const MAX_SOURCES = 10;
/** Text passed in the call. More than the model is sent of all sources together would be cut anyway. */
export const MAX_TEXT_CHARS = MAX_SOURCE_CHARS;

export type Allowance = { ok: true } | { ok: false; retryAt: number };

/**
 * At most `max` uses per key in any `windowMs`. A refused use is not counted. Kept in memory: one process serves
 * the site, and a restart forgetting the counts only errs toward letting a call through.
 */
export function rateLimit(max: number, windowMs: number) {
  const uses = new Map<string, number[]>();
  return (key: string, now = Date.now()): Allowance => {
    const recent = (uses.get(key) ?? []).filter((at) => now - at < windowMs);
    if (recent.length >= max) { uses.set(key, recent); return { ok: false, retryAt: recent[0] + windowMs }; }
    uses.set(key, [...recent, now]);
    return { ok: true };
  };
}

/** "at 14:32 UTC (in 12 minutes)": when a refused caller may try again. */
export function retryWhen(retryAt: number, now = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((retryAt - now) / 60_000));
  return `at ${new Date(retryAt).toISOString().slice(11, 16)} UTC (in ${minutes} minute${minutes === 1 ? "" : "s"})`;
}

/** Runs one piece of work at a time, in the order asked. For reading files and URLs, which is what fills memory. */
export function oneAtATime() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const run = last.then(work, work);
    last = run.catch(() => undefined);
    return run;
  };
}

/** A page's last AI turn, as read_page reports it. */
export type TurnState = { status: "ready" } | { status: "generating" } | { status: "failed"; error: string };

export const INTERRUPTED = "Generation was interrupted before it finished (WebDeck restarted). Nothing was saved. Call generate_page again.";

/**
 * A turn is a user message answered by an assistant message. A last message without an answer is being written
 * when this process is writing it, and failed otherwise: with the logged reason, or interrupted when there is none.
 */
export function turnState(o: { lastRole: "user" | "assistant" | null; running: boolean; failure: string | null }): TurnState {
  if (o.lastRole !== "user") return { status: "ready" };
  if (o.running) return { status: "generating" };
  return { status: "failed", error: o.failure ?? INTERRUPTED };
}

type FileRow = { id: string; orgId: string; uploadedBy: string | null; purpose: "knowledge" | "report"; status: string }; // kind-audit:ok

/**
 * The asked-for ids that are not files this member uploaded for pages. Someone else's file, a knowledge-base file
 * and an id that does not exist are all the same answer, so an id tells nothing about files that are not yours.
 */
export function filesNotYours(ids: string[], rows: FileRow[], who: { orgId: string; userId: string }): string[] {
  const mine = new Set(rows.filter((f) => f.orgId === who.orgId && f.uploadedBy === who.userId && f.purpose === "report" && f.status !== "failed").map((f) => f.id)); // kind-audit:ok
  return ids.filter((id) => !mine.has(id));
}
