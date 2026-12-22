// Checks the calculations a model declares against the results it worked out itself. Pure, no DB.
import { computeDerived, formatValue, type DerivedOp, type DeckValue, type ValueSource } from "../../../../packages/deck/src/data";

type Derived = DeckValue & { source: Extract<ValueSource, { kind: "derived" }> };
const isDerived = (v: DeckValue | undefined): v is Derived => v?.source?.kind === "derived";

export type DerivedCheck = {
  values: DeckValue[];
  /** Keys whose formula, however it is read, does not give the model's own result; the slide shows `shown`. */
  mismatched: { key: string; claimed: string; shown: string }[];
};

const decimals = (n: number) => String(n).match(/\.(\d+)$/)?.[1].length ?? 0;
/** Whether `claimed` is `n` rounded the way a person rounds: to its own decimals, or within half a percent. */
const rounds = (claimed: number, n: number) => Math.abs(claimed - n) <= Math.max(0.5 * 10 ** -decimals(claimed), Math.abs(n) * 0.005) + 1e-9;

/** Whether the model's result is what its formula gives. A percentage may be claimed as 25 or as 0.25. */
function agrees(claimed: number, v: DeckValue): boolean {
  if (typeof v.value !== "number") return false;
  if (v.unit !== "%") return rounds(claimed, v.value);
  // a fraction shown as a percentage carries a display; anything else is already in points
  const points = v.display ? v.value * 100 : v.value;
  return rounds(claimed, points) || (Math.abs(claimed) <= 1 && claimed !== 0 && rounds(claimed * 100, points));
}

/** The other calculations the same two values could have been meant for. */
function readings({ op, of }: Derived["source"]): { op: DerivedOp; of: string[] }[] {
  if (of.length !== 2) return [];
  const swapped = [of[1], of[0]];
  if (op === "diff") return [{ op, of: swapped }];
  if (op !== "ratio" && op !== "pct_change") return [];
  const other = op === "ratio" ? "pct_change" : "ratio";
  return [{ op, of: swapped }, { op: other, of }, { op: other, of: swapped }];
}

/**
 * The slide shows what the server computes from a formula, so a wrong op or order shows a wrong number even when the
 * model knew the right one ("25%" claimed, pct_change of 12 and 3 written: 300%). Where another reading of the same two
 * values gives the model's result, that reading is taken; where none does, the key is reported.
 * `known` are the values the model was given; its own incoming ones win, as they are what it calculated with.
 */
export function checkDerived(incoming: DeckValue[], known: Record<string, DeckValue>): DerivedCheck {
  const values: Record<string, DeckValue> = { ...known };
  for (const v of incoming) values[v.key] = v;
  const mismatched: DerivedCheck["mismatched"] = [];
  const wrong = new Set<string>();
  const seen = new Set<string>();
  const own = new Set(incoming.map((v) => v.key));

  const check = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const v = values[key];
    if (!isDerived(v) || !own.has(key)) return;
    v.source.of.forEach(check);
    const claimed = v.value;
    const compute = (source: Derived["source"]) => computeDerived({ ...values, [key]: { ...v, source } })[key];
    const result = compute(v.source);
    if (typeof claimed !== "number" || result.value === "" || agrees(claimed, result)) return;
    // an input that is itself off explains the difference
    if (v.source.of.some((k) => wrong.has(k))) { wrong.add(key); return; }
    const fits = readings(v.source).filter((r) => agrees(claimed, compute({ kind: "derived", ...r })));
    if (fits.length === 1) { values[key] = { ...v, source: { kind: "derived", ...fits[0] } }; return; }
    wrong.add(key);
    mismatched.push({ key, claimed: formatValue({ ...v, display: undefined }), shown: formatValue(result) });
  };
  incoming.forEach((v) => check(v.key));
  return { values: incoming.map((v) => values[v.key]), mismatched };
}
