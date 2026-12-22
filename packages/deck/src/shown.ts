// What a page shows of a deck's data. Pages are rendered from this and never from DeckData, so a field added there
// reaches no page until it is listed here.
import { isMissing, type DeckChart, type DeckData, type DeckValue } from "./data";
import type { Words } from "./words";

export type ShownValue = {
  value: number | string;
  unit?: string;
  display?: string;
  /** What to call it where the page says it is missing; only a missing value has one. */
  label?: string;
};

export type ShownChart = {
  type: DeckChart["type"];
  title?: string;
  categories: string[];
  series: { name: string; valueKeys: string[] }[];
  /** The names under the chart that say where its numbers come from. */
  sources?: string[];
};

/** Keyed as the Markdown refers to them. */
export type ShownData = { values: Record<string, ShownValue>; charts: Record<string, ShownChart> };

declare const forReaders: unique symbol;
/** The data of a page that leaves the company. Only `readerData` makes it, so DeckData cannot be passed in its place. */
export type ReaderData = ShownData & { readonly [forReaders]: true };

const mapValues = <A, B>(from: Record<string, A>, fn: (a: A) => B): Record<string, B> =>
  Object.fromEntries(Object.entries(from).map(([k, v]) => [k, fn(v)]));

/** Every field is named one by one: spreading would let the next internal one through. */
const shown = (data: DeckData, sourcesOf: (chart: DeckChart) => string[]): ShownData => ({
  values: mapValues(data.values, (v) => ({ value: v.value, unit: v.unit, display: v.display, label: isMissing(v) ? v.label : undefined })),
  charts: mapValues(data.charts, (c) => ({
    type: c.type, title: c.title, categories: c.categories,
    series: c.series.map((s) => ({ name: s.name, valueKeys: s.valueKeys })),
    sources: sourcesOf(c),
  })),
});

/**
 * The names of the files, or of the product cards typed by hand, that the chart's numbers come from. A source with no
 * name goes by one of the words in `unnamed`, or is left out.
 */
function sourceNames(chart: DeckChart, values: Record<string, DeckValue>, fileNames: Record<string, string>, unnamed?: Words): string[] {
  const names = new Set<string | undefined>();
  const seen = new Set<string>();
  const walk = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const src = values[key]?.source;
    if (!src) return;
    if (src.kind === "derived") src.of.forEach(walk);
    else if (src.kind === "card") names.add(src.file ?? src.card ?? unnamed?.knowledge);
    else names.add(fileNames[src.fileId] ?? unnamed?.fileDeleted);
  };
  chart.series.forEach((s) => s.valueKeys.forEach(walk));
  return [...names].filter((n) => n !== undefined);
}

/** What readers may get of `data`. `fileNames` (file id → name) is given only when they are to see the sources of the charts. */
export const readerData = (data: DeckData, fileNames?: Record<string, string>): ReaderData =>
  shown(data, (c) => (fileNames ? sourceNames(c, data.values, fileNames) : [])) as ReaderData;

/** What the people working on the page see; without `fileNames`, no sources. */
export const studioData = (data: DeckData, w: Words, fileNames?: Record<string, string>): ShownData =>
  shown(data, (c) => (fileNames ? sourceNames(c, data.values, fileNames, w) : []));
