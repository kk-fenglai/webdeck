// A page that is finished when it comes in, pasted or uploaded on the website. Shared with the browser, which checks it first.
import { msg, type Message } from "../i18n/errors";
import { extractDocument } from "./patch";

export const MAX_PAGE_CHARS = 400_000;
/** The version note of a page that came in this way. */
export const IMPORTED = "import";
/** The version note of words changed by hand in the studio. */
export const BY_HAND = "by-hand";

/** Why this cannot be saved as a page, or null. The connector refuses the same (freePageHtml). */
export function finishedPageProblem(html: string): Message | null {
  const doc = extractDocument(html);
  if (!doc) return msg("html.document");
  return doc.length > MAX_PAGE_CHARS ? msg("html.long", { max: MAX_PAGE_CHARS }) : null;
}
