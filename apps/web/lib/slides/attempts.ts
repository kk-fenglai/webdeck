// One AI turn across its model calls: what has been accepted, how the latest call ended, and what a further call
// is told. Pure, no DB.
import type { DeckChart, DeckValue } from "../../../../packages/deck/src/data";
import type { Rejected } from "./stream";
import { msg, type Message } from "../i18n/errors";

/** Model calls a turn may add to its first one. */
export const MAX_REPAIRS = 2;

/** How one model call ended. */
export type AttemptEnd =
  | { kind: "complete" }
  /** The output limit cut it off. */
  | { kind: "truncated" }
  /** The parser refused the output: invalid <data>, or it ended inside a tag. `detail` is for the model alone, see ReportEvent. */
  | { kind: "rejected"; reason: Message; detail: string }
  /** The API failed or the model refused. Never repaired. */
  | { kind: "failed"; message: Message }
  | { kind: "aborted" };

type Repairable = Extract<AttemptEnd, { kind: "truncated" | "rejected" }>;

export type SlideReplacement = { index: number; markdown: string };

/**
 * A turn across its model calls. What is accepted is final: a later call adds to it and never rewrites it, so a
 * slide is shown once and keeps its position.
 */
export type TurnDraft = {
  slides: string[];
  /** Targeted `<slide replace="N">` replacements (0-based `index`); empty on whole-deck turns. */
  replacements: SlideReplacement[];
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
  /** Null before the first call. */
  last: AttemptEnd | null;
};

/** What a further model call in the same turn is told about the calls before it. */
export type Repair =
  /** Nothing was accepted: the whole turn is asked for again. */
  | { kind: "retry"; cause: Repairable }
  /** Something was accepted: only what is missing is asked for. */
  | { kind: "continue"; cause: Repairable; slides: string[]; replacements?: SlideReplacement[]; values: DeckValue[]; charts: DeckChart[]; lang: string | null };

export const newDraft = (): TurnDraft => ({ slides: [], replacements: [], values: [], charts: [], rejected: [], reply: "", lang: null, replyLang: null, calls: 0, last: null });

/** The further call this turn should make, or null when it is finished or out of calls. A turn starts over at most once. */
export function nextRepair(d: TurnDraft): Repair | null {
  const cause = d.last;
  if (!cause || (cause.kind !== "truncated" && cause.kind !== "rejected") || d.calls > MAX_REPAIRS) return null;
  if (d.slides.length || d.replacements.length || d.values.length || d.charts.length) {
    // copies: the draft goes on growing while the call that is told this runs
    return { kind: "continue", cause, slides: [...d.slides], ...(d.replacements.length ? { replacements: [...d.replacements] } : {}), values: [...d.values], charts: [...d.charts], lang: d.lang };
  }
  return d.calls === 1 ? { kind: "retry", cause } : null;
}

/** Why a call that did not complete stopped, for the run log and the person. */
export function endReason(end: Exclude<AttemptEnd, { kind: "complete" }>): Message {
  if (end.kind === "truncated") return msg("ai.truncated");
  if (end.kind === "rejected") return end.reason;
  return end.kind === "failed" ? end.message : msg("aborted");
}
