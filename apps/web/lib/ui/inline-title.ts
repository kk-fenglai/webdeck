import type { Edits } from "@/lib/form-edits";

export const TITLE_MAX_LENGTH = 120;

export type RenamePlan =
  | { kind: "revert" }
  | { kind: "noop" }
  | { kind: "save"; title: string; edits: Edits };

/** Normalizes an inline title edit and decides whether to revert, skip, or send an update. */
export function prepareRename(current: string, draft: string): RenamePlan {
  const next = draft.trim().slice(0, TITLE_MAX_LENGTH);
  if (!next) return { kind: "revert" };
  if (next === current.trim()) return { kind: "noop" };
  return { kind: "save", title: next, edits: { title: { was: current, now: next } } };
}
