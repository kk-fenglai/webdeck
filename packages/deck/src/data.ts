export type DerivedOp = "sum" | "diff" | "product" | "pct_change" | "ratio" | "avg";

export type ValueSource =
  | { kind: "cell"; fileId: string; sheet: string; cell: string }
  | { kind: "quote"; fileId: string; page: number; quote: string }
  /**
   * A field of a reviewed product card. The server fills in the names, which outlive the card itself; no file: a person typed it.
   * In a spreadsheet `page` counts sheets and `sheet` is the name; values saved before `sheet` was recorded have only the number.
   */
  | { kind: "card"; cardId: string; field: string; card?: string; file?: string; page?: number; sheet?: string }
  | { kind: "derived"; op: DerivedOp; of: string[] };

export type DeckValue = {
  key: string;
  label: string;
  value: number | string;
  unit?: string;
  display?: string;
  source: ValueSource | null;
  edited: { by: string; at: string; original: number | string } | null;
  /** Set when the value came from a Claude conversation through the connector: no source file backs it. */
  origin?: "claude";
};

export type DeckChart = {
  key: string;
  type: "bar" | "line" | "table";
  title?: string;
  categories: string[];
  series: { name: string; valueKeys: string[] }[];
};

export type DeckData = {
  values: Record<string, DeckValue>;
  charts: Record<string, DeckChart>;
};

/** The part of a value that is written out. */
type Quantity = Pick<DeckValue, "value" | "unit" | "display">;

/** A value the slide cannot show: absent, or a derived value that could not be computed (value ""). */
export function isMissing(v: Quantity | undefined): boolean {
  return !v || v.value === "" || (typeof v.value === "number" && !Number.isFinite(v.value));
}

/** 2018 and 2018年, not 2,018: a whole number from 1900 to 2099 with no unit, or with the unit "year", reads as a year. */
const isYear = (n: number, unit = "") => Number.isInteger(n) && n >= 1900 && n <= 2099 && /^(?:年[度份]?)?$/.test(unit.trim());

export const formatNumber = (n: number, unit?: string): string => (isYear(n, unit) ? String(n) : n.toLocaleString("en-US"));

export function formatValue(v: Quantity): string {
  if (v.display) return v.display;
  if (typeof v.value === "number" && !Number.isFinite(v.value)) return "";
  const text = typeof v.value === "number" ? formatNumber(v.value, v.unit) : v.value;
  const unit = v.unit?.trim() ?? "";
  // "45 days" and "320 USD", but "45天" and "3.2M": one letter reads as part of the number
  return `${text}${/^\p{Script=Latin}{2}/u.test(unit) ? " " : ""}${unit}`;
}

let words: Intl.Segmenter | undefined;

/** Whether `unit`, which `text` starts with, ends there as a word: 个 does in "个起订", not in "个性化". */
function endsAsWord(text: string, unit: string): boolean {
  const next = text.slice(unit.length);
  if (!next || !/^[\p{L}\p{N}]/u.test(next) || /[^\p{L}\p{N}]$/u.test(unit)) return true;
  if (/[\p{Script=Latin}\p{N}]$/u.test(unit)) return !/^[\p{Script=Latin}\p{N}]/u.test(next);
  // the segmenter takes "天内" as one word, but the unit still ends before it
  if (/^[内后前起以]/.test(next)) return true;
  words ??= new Intl.Segmenter("zh", { granularity: "word" });
  return [...words.segment(text)].some((w) => w.index === unit.length);
}

/**
 * The text after a shown value without the value's own unit at its start: a value shows with its unit, and the writer
 * of the slide often adds the unit again ("{{v:moq}} 个" would read "30个 个").
 */
export function dropRepeatedUnit(v: Quantity, after: string): string {
  const unit = v.display ? (v.display.trim().endsWith("%") ? "%" : "") : v.unit?.trim() ?? "";
  if (!unit) return after;
  const rest = after.replace(/^[ \t\u00a0]+/, "");
  return rest.slice(0, unit.length).toLowerCase() === unit.toLowerCase() && endsAsWord(rest, rest.slice(0, unit.length)) ? rest.slice(unit.length) : after;
}

const round = (n: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

function apply(op: DerivedOp, n: number[]): number | "" {
  if (n.length === 0) return "";
  const out = (x: number) => (Number.isFinite(x) ? x : "");
  switch (op) {
    case "sum":
      return out(round(n.reduce((a, b) => a + b, 0), 8));
    case "avg":
      return out(round(n.reduce((a, b) => a + b, 0) / n.length, 8));
    case "product":
      return out(round(n.reduce((a, b) => a * b, 1), 8));
    case "diff":
      return n.length === 2 ? out(round(n[0] - n[1], 8)) : "";
    case "ratio":
      return n.length === 2 && n[1] !== 0 ? out(round(n[0] / n[1], 4)) : "";
    case "pct_change":
      return n.length === 2 && n[1] !== 0 ? out(round(((n[0] - n[1]) / n[1]) * 100, 1)) : "";
  }
}

const NUMBER = /^-?\d[\d,]*(?:\.\d+)?$/;
const toNumber = (t: string) => (NUMBER.test(t) ? Number(t.replace(/,/g, "")) : NaN);

/** Decimals used in a "12.5%" style display (0 when none). */
const decimalsOf = (display: string) => display.match(/\.(\d+)\s*%/)?.[1].length ?? 0;

/**
 * A value stored as a fraction but shown as a percentage: a spreadsheet cell 0.18 formatted "18%" keeps
 * value 0.18 and display "18%". The display may be rounded, so it matches when it is within half a unit of
 * its last decimal (0.1823 shown "18%", 0.1823 shown "18.2%"). Values stored in points carry unit "%"
 * instead and need no special care.
 */
export function isPercentFraction(v: DeckValue): boolean {
  if (typeof v.value !== "number" || !v.display) return false;
  const m = v.display.trim().match(/^(-?[\d,]*\.?\d+)\s*%$/);
  if (!m) return false;
  const shown = toNumber(m[1]);
  return Number.isFinite(shown) && Math.abs(shown - v.value * 100) <= 0.5 * 10 ** -decimalsOf(v.display) + 1e-9;
}

/** A fraction written as a percentage with exactly the decimals it needs (0.175 → "17.5%", 0.16 → "16%"), at most 4. */
export const percentText = (fraction: number) => `${Number((fraction * 100).toFixed(4))}%`;

/**
 * Returns a copy of `values` with every derived value recomputed from its inputs. A derived value never keeps
 * a stored display: with unit "%" it is shown as a percentage of the fraction when the result is a fraction
 * (ratio, or sum/diff/avg of percent-fraction inputs); otherwise it shows value + unit.
 */
export function computeDerived(values: Record<string, DeckValue>): Record<string, DeckValue> {
  const done = new Map<string, DeckValue>();
  const visiting = new Set<string>();

  const resolve = (key: string): DeckValue | undefined => {
    const v = values[key];
    if (!v) return undefined;
    const src = v.source;
    if (!src || src.kind !== "derived") return v;
    const cached = done.get(key);
    if (cached) return cached;
    if (visiting.has(key)) return { ...v, value: "" };
    visiting.add(key);
    const inputs = src.of.map(resolve);
    visiting.delete(key);
    const nums = inputs.map((x) => x?.value);
    let result: number | string = "";
    if (nums.every((x) => typeof x === "number" && Number.isFinite(x))) result = apply(src.op, nums as number[]);
    const { display: _display, ...rest } = v;
    void _display;
    const out: DeckValue = { ...rest, value: result };
    const fraction = src.op === "ratio" || (src.op !== "pct_change" && inputs.every((x) => x && isPercentFraction(x)));
    if (v.unit === "%" && fraction && typeof result === "number") out.display = percentText(result);
    done.set(key, out);
    return out;
  };

  const out: Record<string, DeckValue> = {};
  for (const key of Object.keys(values)) out[key] = resolve(key)!;
  return out;
}
