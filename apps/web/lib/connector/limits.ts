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
 * At most `max` uses per key in any `windowMs`. A refused use is not counted. Kept in memory, so every server process
 * counts on its own and a restart forgets: both only err toward letting a call through. Keys out of use are dropped.
 */
export function rateLimit(max: number, windowMs: number) {
  const uses = new Map<string, number[]>();
  let swept = 0;
  return (key: string, now = Date.now()): Allowance => {
    if (now - swept >= windowMs) {
      swept = now;
      for (const [k, at] of uses) if (now - at[at.length - 1] >= windowMs) uses.delete(k);
    }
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

/** How many times one generate_page call is started: the first run, and one more after an interruption. */
export const MAX_ATTEMPTS = 2;
export const INTERRUPTED = "Generation was interrupted before it finished (WebDeck restarted) and could not be resumed. Nothing it wrote was saved. Call generate_page again.";
/** The stage a generate_page run logs when it starts, with its request; read_page counts them to know whether a run was resumed. */
export const GENERATION_START = "connector-start";
export const TURN_INTERRUPTED = "The last change to this page was interrupted before it finished (WebDeck restarted). Nothing was saved.";

/**
 * A turn is a user message answered by an assistant message. A last message without an answer is being written while
 * someone holds the page (`running`), failed with the logged reason when there is one, and was otherwise interrupted.
 * `attempts` counts the generate_page runs started for that message: an interrupted generation that has had only its
 * first run is to be resumed; a studio turn (no runs) or a resumed one has failed.
 */
export function turnState(o: { lastRole: "user" | "assistant" | null; running: boolean; failure: string | null; attempts: number }): TurnState | { status: "resume" } {
  if (o.lastRole !== "user") return { status: "ready" };
  if (o.running) return { status: "generating" };
  if (o.failure) return { status: "failed", error: o.failure };
  if (o.attempts === 0) return { status: "failed", error: TURN_INTERRUPTED };
  return o.attempts < MAX_ATTEMPTS ? { status: "resume" } : { status: "failed", error: INTERRUPTED };
}

/** How long after its first run an interrupted generation is still restarted: past the lock's lifetime, with room for polling. */
export const RESUME_WITHIN_MS = 15 * 60_000;

/**
 * Whether an interrupted generation may be restarted: soon after it started, and only while nothing has been saved
 * to the page since, so a late read_page never writes the old instruction over the user's own edits.
 */
export function resumable(o: { startedAt: Date; now: Date; saved: boolean }): boolean {
  return !o.saved && o.now.getTime() - o.startedAt.getTime() < RESUME_WITHIN_MS;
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
