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

/** Attachment ids the caller sent that are not linked to this report. */
export function unlinkedAttachments(ids: string[], linked: Iterable<string>): string[] {
  const ok = new Set(linked);
  return ids.filter((id) => !ok.has(id));
}

export type EmbedNames = { files: Record<string, string>; users: Record<string, string> };

/**
 * The data copy written into <script id="webdeck-data">: metadata, every value with its origin and edit record,
 * chart definitions. No source text and no internal ids: files appear by name, editors by display name
 * (omitted when unknown).
 */
export function reportEmbed(
  deck: { title: string; period: string | null },
  departmentName: string | null,
  author: string | null,
  version: number,
  data: DeckData,
  publishedAt: Date = new Date(),
  names: EmbedNames = { files: {}, users: {} },
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data.values)) {
    let source: unknown = v.source;
    if (v.source && v.source.kind !== "derived") {
      const { fileId, ...rest } = v.source;
      const file = names.files[fileId];
      source = { ...rest, ...(file ? { file } : {}) };
      if (v.source.kind === "quote") delete (source as { quote?: string }).quote;
    }
    let edited: unknown = null;
    if (v.edited) {
      const by = names.users[v.edited.by];
      edited = { ...(by ? { by } : {}), at: v.edited.at, original: v.edited.original };
    }
    values[k] = { ...v, source, edited };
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
