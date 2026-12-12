import { computeDerived, type DeckValue } from "../../../../packages/deck/src/data";

export type MergeResult = {
  values: Record<string, DeckValue>;
  /** Keys of manually edited values that were preserved. */
  kept: string[];
  /** Edited keys whose source value in the file has changed since the edit. */
  sourceChanged: { key: string; edited: unknown; fileNow: unknown }[];
};

const same = (a: unknown, b: unknown) =>
  typeof a === "number" && typeof b === "number" ? a === b : String(a) === String(b);

/**
 * Merge freshly generated values into the stored ones. Manually edited values
 * are never replaced, removed or re-keyed; unedited ones follow the AI output.
 * `current` must be read at merge time so edits made during generation win.
 */
export function mergeValues(
  current: Record<string, DeckValue>,
  incoming: DeckValue[],
  opts: { scope: "deck" | "slide" },
): MergeResult {
  const values: Record<string, DeckValue> = {};
  const kept: string[] = [];
  const sourceChanged: MergeResult["sourceChanged"] = [];

  for (const [key, v] of Object.entries(current)) {
    if (v.edited) {
      values[key] = v;
      kept.push(key);
    } else if (opts.scope === "slide") {
      values[key] = v;
    }
  }

  for (const v of incoming) {
    const existing = current[v.key];
    if (existing?.edited) {
      if (!same(v.value, existing.edited.original)) {
        sourceChanged.push({ key: v.key, edited: existing.value, fileNow: v.value });
      }
      continue;
    }
    values[v.key] = v;
  }

  // Edited values act as plain inputs while recomputing, then are restored.
  const forCompute: Record<string, DeckValue> = {};
  for (const [key, v] of Object.entries(values)) {
    forCompute[key] = v.edited ? { ...v, source: null } : v;
  }
  const computed = computeDerived(forCompute);
  for (const key of Object.keys(values)) {
    values[key] = values[key].edited ? values[key] : computed[key];
  }

  return { values, kept, sourceChanged };
}
