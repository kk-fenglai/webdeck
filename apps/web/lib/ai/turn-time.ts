// The time one AI turn on a page has, whichever kind of page it writes and whoever started it.

/** How long the model may work on one turn, inside the chat routes' 300 s limit with room left to save. */
export const TURN_BUDGET_MS = 280_000;

/** A whole answer takes about this long (measured on the live site, 2026-12-22): with less left, a request is not sent again. */
const ANSWER_MS = 90_000;

/** `deadline(ms)` is a signal that fires `ms` from now. Tests replace it. */
export type TurnClock = { now: () => number; deadline: (ms: number) => AbortSignal };
export const turnClock: TurnClock = { now: () => Date.now(), deadline: (ms) => AbortSignal.timeout(ms) };

/** One turn's time: when it is over, and until when a request that waited or got no answer may be sent again. */
export function turnTime(clock: TurnClock, budgetMs: number) {
  const startedAt = clock.now();
  const deadlineAt = startedAt + Math.max(0, budgetMs);
  return {
    deadline: clock.deadline(Math.max(0, budgetMs)), retryUntil: deadlineAt - ANSWER_MS,
    spent: () => clock.now() - startedAt, left: () => deadlineAt - clock.now(), mayAskAgain: () => clock.now() <= deadlineAt - ANSWER_MS,
  };
}
