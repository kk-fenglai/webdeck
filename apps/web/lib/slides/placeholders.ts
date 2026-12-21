// What a reader would still see as "to be filled in" on a page about to be published. Pure, no DB.
import { TODO_MARK } from "../../../../packages/deck/src/markdown";
import { reportSlides } from "./turn";

const count = (text: string) => [...text.matchAll(TODO_MARK)].length;

/** The placeholders in the slides, without the speaker notes, and the pages (1-based) that have any. */
export function slidePlaceholders(markdown: string): { total: number; pages: number[] } {
  const perSlide = reportSlides(markdown).map((s) => count(s.split(/^\?\?\?\s*$/m)[0]));
  return { total: perSlide.reduce((a, b) => a + b, 0), pages: perSlide.flatMap((n, i) => (n ? [i + 1] : [])) };
}

/** The placeholders in a free page's document; it has no page numbers. */
export const htmlPlaceholders = (html: string): { total: number; pages: number[] } => ({ total: count(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")), pages: [] });
