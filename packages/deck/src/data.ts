export type DerivedOp = "sum" | "diff" | "pct_change" | "ratio" | "avg";

export type ValueSource =
  | { kind: "cell"; fileId: string; sheet: string; cell: string }
  | { kind: "quote"; fileId: string; page: number; quote: string }
  | { kind: "derived"; op: DerivedOp; of: string[] };

export type DeckValue = {
  key: string;
  label: string;
  value: number | string;
  unit?: string;
  display?: string;
  source: ValueSource | null;
  edited: { by: string; at: string; original: number | string } | null;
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

export function formatValue(v: DeckValue): string {
  if (v.display) return v.display;
  if (typeof v.value === "number" && !Number.isFinite(v.value)) return "";
  const text = typeof v.value === "number" ? v.value.toLocaleString("en-US") : v.value;
  return `${text}${v.unit ?? ""}`;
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
    case "diff":
      return n.length === 2 ? out(round(n[0] - n[1], 8)) : "";
    case "ratio":
      return n.length === 2 && n[1] !== 0 ? out(round(n[0] / n[1], 4)) : "";
    case "pct_change":
      return n.length === 2 && n[1] !== 0 ? out(round(((n[0] - n[1]) / n[1]) * 100, 1)) : "";
  }
}

/** Returns a copy of `values` with every derived value recomputed from its inputs. */
export function computeDerived(values: Record<string, DeckValue>): Record<string, DeckValue> {
  const out: Record<string, DeckValue> = {};
  const done = new Map<string, number | string>();
  const visiting = new Set<string>();

  const resolve = (key: string): number | string => {
    const v = values[key];
    if (!v) return "";
    const src = v.source;
    if (!src || src.kind !== "derived") return v.value;
    const cached = done.get(key);
    if (cached !== undefined) return cached;
    if (visiting.has(key)) return "";
    visiting.add(key);
    const inputs = src.of.map(resolve);
    visiting.delete(key);
    let result: number | string = "";
    if (inputs.every((x) => typeof x === "number" && Number.isFinite(x))) {
      result = apply(src.op, inputs as number[]);
    }
    done.set(key, result);
    return result;
  };

  for (const key of Object.keys(values)) {
    out[key] = { ...values[key], value: resolve(key) };
  }
  return out;
}
