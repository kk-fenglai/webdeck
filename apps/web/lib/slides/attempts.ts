// One AI turn across its model calls: what has been accepted, how the latest call ended, and what a further call
// is told. Pure, no DB.
import type { DeckChart, DeckValue } from "../../../../packages/deck/src/data";
import type { Rejected } from "./stream";
import { msg, type ErrorCode, type Message } from "../i18n/errors";

/** Model calls a turn may add to its first one. */
export const MAX_REPAIRS = 2;

/** How one model call ended. */
export type AttemptEnd =
  | { kind: "complete" }
  /** The output limit cut it off. */
  | { kind: "truncated" }
  /** The parser refused the output: invalid <data>, or it ended inside a tag. `detail` is for the model alone, see ReportEvent. */
  | { kind: "rejected"; reason: Message; detail: string }
  /** The model went silent, or its stream broke off without an end. `message` is for the person. */
  | { kind: "stalled"; message: Message }
  /** The turn's time ran out. Never repaired. */
  | { kind: "timeout"; message: Message }
  /** The API failed, or the connection to it. Never repaired. */
  | { kind: "failed"; message: Message }
  /** The model or its provider declined the content. Never repaired, and what was written before it is not kept. */
  | { kind: "refused"; message: Message }
  | { kind: "aborted" };

type Repairable = Extract<AttemptEnd, { kind: "truncated" | "rejected" | "stalled" }>;

/**
 * A turn across its model calls. What is accepted is final: a later call adds to it and never rewrites it, so a
 * slide is shown once and keeps its position.
 */
export type TurnDraft = {
  slides: string[];
  values: DeckValue[];
  charts: DeckChart[];
  /** <data> entries the parser dropped as malformed. */
  rejected: Rejected[];
  reply: string;
  /** The language the model said it writes in; null until it names a valid one. */
  lang: string | null;
  /** The language the model said its reply is in, as a valid code; null until it names one. */
  replyLang: string | null;
  /** Model calls made so far. */
  calls: number;
  /** Calls so far that ended in silence. */
  stalls: number;
  /** Null before the first call. */
  last: AttemptEnd | null;
};

/** What a further model call in the same turn is told about the calls before it. */
export type Repair =
  /** Nothing was accepted: the whole turn is asked for again. */
  | { kind: "retry"; cause: Repairable }
  /** Something was accepted: only what is missing is asked for. */
  | { kind: "continue"; cause: Repairable | { kind: "timeout" }; slides: string[]; values: DeckValue[]; charts: DeckChart[]; lang: string | null };

export const newDraft = (): TurnDraft => ({ slides: [], values: [], charts: [], rejected: [], reply: "", lang: null, replyLang: null, calls: 0, stalls: 0, last: null });

/**
 * The further call this turn should make, or null when it is finished or out of calls. A turn starts over at most once,
 * and is asked for again after a silence at most once.
 */
export function nextRepair(d: TurnDraft): Repair | null {
  const cause = d.last;
  if (!cause || (cause.kind !== "truncated" && cause.kind !== "rejected" && cause.kind !== "stalled") || d.calls > MAX_REPAIRS) return null;
  if (cause.kind === "stalled" && d.stalls > 1) return null;
  if (d.slides.length || d.values.length || d.charts.length) return continuation(d, cause);
  return d.calls === 1 ? { kind: "retry", cause } : null;
}

/** Asks for what `d` still lacks. Copies: the draft goes on growing while the call that is told this runs. */
export const continuation = (d: TurnDraft, cause: Extract<Repair, { kind: "continue" }>["cause"]): Repair =>
  ({ kind: "continue", cause, slides: [...d.slides], values: [...d.values], charts: [...d.charts], lang: d.lang });

/** How a call that threw ended, from the reason it was given. */
export const failedEnd = (message: Message): AttemptEnd => ({ kind: message.code === "ai.refused" ? "refused" : "failed", message });

const PART_REASON: Partial<Record<ErrorCode, Extract<ErrorCode, `ai.part.${string}`>>> = {
  "ai.timeout": "ai.part.timeout", "ai.stalled": "ai.part.stalled", "ai.interrupted": "ai.part.interrupted", "ai.unreachable": "ai.part.unreachable", "ai.busy": "ai.part.busy",
  "ai.queueFull": "ai.part.queueFull", "ai.noCredit": "ai.part.noCredit", "ai.creditShort": "ai.part.creditShort", "ai.unavailable": "ai.part.unavailable",
};

/**
 * What a turn says that ended this way with `pages` slides of a new page written: that they are saved, and why the rest is
 * missing. Null when they are not kept: the content was declined, the caller stopped the turn, or its last call was cut
 * off or malformed.
 */
export function partSaved(end: AttemptEnd, pages: number): Message | null {
  if (end.kind !== "timeout" && end.kind !== "stalled" && end.kind !== "failed") return null;
  return msg("ai.partial", { n: pages, reason: { code: PART_REASON[end.message.code] ?? "ai.part.failed" } });
}

/** Why a call that did not complete stopped, for the run log and the person. */
export function endReason(end: Exclude<AttemptEnd, { kind: "complete" }>): Message {
  if (end.kind === "truncated") return msg("ai.truncated");
  if (end.kind === "rejected") return end.reason;
  return end.kind === "aborted" ? msg("aborted") : end.message;
}
