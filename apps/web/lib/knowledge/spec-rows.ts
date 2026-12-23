// The rows of a card's specs while its form is open. Pure, no DB and no DOM.
import type { Fields } from "@/lib/form-edits";
import { SPEC_FIELD } from "./cards";

/** `key` belongs to the row for as long as the form is open: a new key makes a new input, and the cursor is gone. `stored`: the saved spec this row shows, as it was last read. */
export type SpecRow = { key: number; name: string; value: string; stored: { name: string; value: string } | null };

const same = (a: string, b: string) => a.trim() === b.trim();
const isBlank = (r: SpecRow) => !r.name.trim() && !r.value.trim() && !r.stored;
const nextKey = (rows: SpecRow[]) => rows.reduce((max, r) => Math.max(max, r.key), -1) + 1;

/** There is always an empty row at the end for one more spec. */
function withBlank(rows: SpecRow[]): SpecRow[] {
  const last = rows.at(-1);
  return last && isBlank(last) ? rows : [...rows, { key: nextKey(rows), name: "", value: "", stored: null }];
}

/** `saved`: the names of the card's specs. `value`: what the form says for one of them, "" when it is to be removed. */
export function followSpecs(rows: SpecRow[], saved: string[], value: (name: string) => string): SpecRow[] {
  const shown = new Set<string>();
  const kept = rows.flatMap((r): SpecRow[] => {
    const name = saved.includes(r.name) ? r.name : r.name.trim();
    if (saved.includes(name) && !shown.has(name) && (r.stored?.name === name || (r.value.trim() && same(r.value, value(name))))) {
      shown.add(name);
      const now = same(r.value, value(name)) ? r.value : value(name);
      return [{ ...r, value: now, stored: { name, value: now } }];
    }
    const untouched = r.stored && r.name === r.stored.name && r.value === r.stored.value;
    return untouched ? [] : [saved.includes(r.stored?.name ?? "") ? r : { ...r, stored: null }];
  });
  const fresh = saved.filter((name) => !shown.has(name) && value(name));
  const from = nextKey(rows);
  const added = fresh.map((name, i): SpecRow => ({ key: from + i, name, value: value(name), stored: { name, value: value(name) } }));
  // before the rows still being typed, and never by moving one: a moved input loses the cursor too
  const end = kept.findLastIndex((r) => r.stored) + 1;
  return withBlank([...kept.slice(0, end), ...added, ...kept.slice(end)]);
}

export const typeInSpec = (rows: SpecRow[], key: number, part: Partial<Pick<SpecRow, "name" | "value">>) => withBlank(rows.map((r) => (r.key === key ? { ...r, ...part } : r)));

/** What the form's fields say after `before` became `rows`. A name without a value is no spec yet, unless it is a saved one that was emptied. */
export function specFields(before: SpecRow[], rows: SpecRow[], saved: string[]): Fields {
  const nameOf = (r: SpecRow) => (saved.includes(r.name) ? r.name : r.name.trim());
  const fields: Fields = Object.fromEntries([...saved, ...before.map(nameOf)].filter(Boolean).map((name) => [SPEC_FIELD + name, ""]));
  for (const r of rows) if (nameOf(r) && (r.value.trim() || r.stored?.name === nameOf(r))) fields[SPEC_FIELD + nameOf(r)] = r.value;
  return fields;
}
