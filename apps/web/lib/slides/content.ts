// Pure helpers for slides: checking chat attachments, and building the machine-readable copy of the deck's data
// embedded in the published page.
import type { DeckData, DeckValue } from "../../../../packages/deck/src/data";

/** Attachment ids the caller sent that are not linked to this report. */
export function unlinkedAttachments(ids: string[], linked: Iterable<string>): string[] {
  const ok = new Set(linked);
  return ids.filter((id) => !ok.has(id));
}

export type EmbedNames = { files: Record<string, string>; users: Record<string, string> };

/**
 * The data copy written into <script id="webdeck-data">: metadata, every value with its origin and edit record,
 * chart definitions. No source text, no internal ids and no sheet names of product cards: files and product cards appear by name, editors by display name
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
    if (v.source?.kind === "card") {
      const { cardId: _cardId, sheet: _sheet, ...rest } = v.source;
      void _cardId; void _sheet;
      source = rest;
    } else if (v.source && v.source.kind !== "derived") {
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

/** When a version was published, as its data copy says; null for a version that was saved but never published. */
export function publishedAtOf(html: string): Date | null {
  const json = html.match(/<script type="application\/json" id="webdeck-data">([\s\S]*?)<\/script>/)?.[1];
  return json ? new Date((JSON.parse(json) as { publishedAt: string }).publishedAt) : null;
}
