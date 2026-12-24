// What a reader would still see as "to be filled in" on a page about to be published. Pure, no DB.
import { isMissing, type DeckData } from "../../../../packages/deck/src/data";
import { TODO_MARK } from "../../../../packages/deck/src/markdown";
import { CHART_REF, refs, reportSlides, VALUE_REF } from "./turn";

const count = (text: string) => [...text.matchAll(TODO_MARK)].length;

/**
 * The placeholders in the slides, and the values and charts shown as missing data because the deck does not have them,
 * without the speaker notes; and the pages (1-based) that have any.
 */
export function slidePlaceholders(markdown: string, data: DeckData): { total: number; pages: number[] } {
  const perSlide = reportSlides(markdown).map((s) => {
    const shown = s.split(/^\?\?\?\s*$/m)[0];
    const values = refs(shown, VALUE_REF).filter((k) => isMissing(data.values[k]));
    const charts = refs(shown, CHART_REF).filter((k) => !data.charts[k]);
    return count(shown) + values.length + charts.length;
  });
  return { total: perSlide.reduce((a, b) => a + b, 0), pages: perSlide.flatMap((n, i) => (n ? [i + 1] : [])) };
}

/** The placeholders in a free page's document; it has no page numbers. */
export const htmlPlaceholders = (html: string): { total: number; pages: number[] } => ({ total: count(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")), pages: [] });
