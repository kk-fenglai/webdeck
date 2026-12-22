// Whether the public link shows what the studio shows. Pure, no DB.
import { isDeepStrictEqual } from "node:util";
import { esc } from "../../../../packages/deck/src/markdown";
import type { DeckData } from "../../../../packages/deck/src/data";

/**
 * Whether the slides changed since `live` was published. Edits in the studio and in the data panel make no version, so
 * version numbers cannot tell; the content does. A version keeps its title and theme only in its HTML.
 */
export function liveIsOutdated(draft: { title: string; theme: string; markdown: string; data: DeckData }, live: { markdown: string; html: string; data: DeckData | null }): boolean {
  return draft.markdown !== live.markdown
    || !isDeepStrictEqual(draft.data, live.data ?? { values: {}, charts: {} })
    || !live.html.includes(`<title>${esc(draft.title)}</title>`)
    || !live.html.includes(` data-theme="${draft.theme}"`);
}
