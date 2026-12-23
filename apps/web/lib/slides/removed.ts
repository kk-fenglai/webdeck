// What a project still holds of a file that is no longer among its sources: figures and charts taken from it, and replies
// written while it was there. They stay for people, since the slides may use them, and are not given to an AI. Which they
// are follows from the project's sources as they are now, so it also holds for an earlier version made current again. Pure, no DB.
import type { DeckChart, DeckData, DeckValue } from "../../../../packages/deck/src/data";
import { slideValueKeys } from "./studio";
import { reportSlides } from "./turn";

type Sources = readonly { id: string }[];

/** The values that hold what a file `from` accepts says, and the ones worked out from those. */
function valuesFrom(values: DeckData["values"], from: (fileId: string) => boolean): Set<string> {
  const found = new Set(Object.values(values).filter((v) => v.source && "fileId" in v.source && from(v.source.fileId)).map((v) => v.key));
  for (let before = -1; before !== found.size;) {
    before = found.size;
    for (const v of Object.values(values)) if (v.source?.kind === "derived" && v.source.of.some((k) => found.has(k))) found.add(v.key);
  }
  return found;
}

/** The values and charts an AI may be given, and the keys of the others, which the slides can still refer to. */
export function dataForAi(data: DeckData, sources: Sources): { values: DeckValue[]; charts: DeckChart[]; withheld: string[] } {
  const here = new Set(sources.map((s) => s.id));
  const gone = valuesFrom(data.values, (id) => !here.has(id));
  const usesGone = (c: DeckChart) => c.series.some((s) => s.valueKeys.some((k) => gone.has(k)));
  const charts = Object.values(data.charts);
  return {
    values: Object.values(data.values).filter((v) => !gone.has(v.key)),
    charts: charts.filter((c) => !usesGone(c)),
    withheld: [...gone, ...charts.filter(usesGone).map((c) => c.key)],
  };
}

const NOT_SHOWN = "(This reply is not shown: it was written with a file that has since been removed from the project.)";

/** The conversation as an AI may be given it. A reply names in `attachments` the files removed since it was written (remove-file.ts). */
export function messagesForAi<M extends { role: "user" | "assistant"; content: string; attachments: string[] }>(messages: M[], sources: Sources): M[] {
  const here = new Set(sources.map((s) => s.id));
  return messages.map((m) => (m.role === "assistant" && m.attachments.some((id) => !here.has(id)) ? { ...m, content: NOT_SHOWN } : m));
}

/** The slides (from 1) that show figures from this file, and the labels of those figures. Words copied from it cannot be told apart. */
export function shownFrom(markdown: string, data: DeckData, fileId: string): { pages: number[]; values: string[] } {
  const found = valuesFrom(data.values, (id) => id === fileId);
  const shown = reportSlides(markdown).map((slide) => slideValueKeys(slide, data).map((k) => k.key).filter((k) => found.has(k)));
  return { pages: shown.flatMap((keys, i) => (keys.length ? [i + 1] : [])), values: [...new Set(shown.flat())].map((k) => data.values[k].label || k) };
}
