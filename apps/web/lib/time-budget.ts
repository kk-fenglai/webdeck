// How long a request may work before it has to stop by itself. The host stops a function at its maxDuration without a word,
// so each of these is shorter: what is left is for saving what was made and saying what was not.

/** For a request that asks the AI and may take 300 s. */
export const TURN_BUDGET_MS = 280_000;
/** For the PDF export, which may take 60 s. Closing the browser comes on top (CLOSE_MS in lib/slides/pdf.ts). */
export const PDF_BUDGET_MS = 50_000;

/** What is left of `budgetMs` for a request that began at `startedAt`; never less than nothing. */
export const timeLeft = (budgetMs: number, startedAt: number) => Math.max(0, startedAt + budgetMs - Date.now());

/** Fires when the budget is spent. One signal goes to every call of the request, so their retries and waits count too. */
export const deadline = (budgetMs: number, startedAt: number) => AbortSignal.timeout(timeLeft(budgetMs, startedAt));
