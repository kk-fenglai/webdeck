// Pure helpers for publishing a report: deciding whether a stored version still matches the draft,
// and building the machine-readable copy of the report's data embedded in the published page.
import type { DeckData, DeckValue } from "../../../../packages/deck/src/data";

/** JSON.stringify with object keys sorted, so equal data compares equal whatever the key order. */
function stable(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(stable).join(",")}]`;
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(x) ?? "null";
}

/** True when a stored version already shows the deck's current Markdown and numbers (proposals: data null on both sides). */
export function sameContent(v: { markdown: string; data: DeckData | null }, deck: { markdown: string }, data: DeckData | null): boolean {
  if (v.markdown !== deck.markdown) return false;
  return stable(v.data) === stable(data);
}

/** The data copy written into <script id="webdeck-data">: metadata, every value with its origin and edit record, chart definitions. No source text. */
export function reportEmbed(
  deck: { title: string; period: string | null },
  departmentName: string | null,
  author: string | null,
  version: number,
  data: DeckData,
  publishedAt: Date = new Date(),
): Record<string, unknown> {
  const values: Record<string, DeckValue> = {};
  for (const [k, v] of Object.entries(data.values)) {
    const source = v.source && v.source.kind === "quote" ? { kind: "quote" as const, fileId: v.source.fileId, page: v.source.page } : v.source;
    values[k] = { ...v, source } as DeckValue;
  }
  return {
    title: deck.title,
    department: departmentName,
    period: deck.period,
    author,
    version,
    publishedAt: publishedAt.toISOString(),
    values,
    charts: data.charts,
  };
}
