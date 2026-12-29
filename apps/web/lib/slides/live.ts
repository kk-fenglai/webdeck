// Whether the public link shows what the studio shows: the one place that decides it, for slides and free pages. Pure, no DB.
import { isDeepStrictEqual } from "node:util";
import { esc } from "../../../../packages/deck/src/html";
import { getTheme } from "../../../../packages/deck/src/themes";
import type { DeckData } from "../../../../packages/deck/src/data";
import { customerOf } from "@/lib/public-html";

type Slides = { kind: "slides"; title: string; theme: string; customerName: string | null; brand: { primary?: string; secondary?: string }; markdown: string; data: DeckData };
type Page = { kind: "page"; title: string; html: string };

/** `live` is the version the link serves; a free page's comes with the title its readers see. */
export function liveIsOutdated(draft: Slides, live: { markdown: string; html: string; data: DeckData | null }): boolean;
export function liveIsOutdated(draft: Page, live: { html: string; title: string }): boolean;
export function liveIsOutdated(draft: Slides | Page, live: { html: string; title?: string; markdown?: string; data?: DeckData | null }): boolean {
  if (draft.kind === "page") return draft.html !== live.html || draft.title !== live.title;
  // Edits in the studio and in the data panel make no version, so version numbers cannot tell; the content does. A
  // version keeps its title, theme, customer and brand colours only in its HTML.
  const tag = live.html.match(/<html\b[^>]*>/)?.[0] ?? "";
  const colour = (name: string) => tag.match(new RegExp(`--${name}:([^;"]*)`))?.[1];
  const branded = getTheme(draft.theme).brand;
  return draft.markdown !== live.markdown
    || !isDeepStrictEqual(draft.data, live.data ?? { values: {}, charts: {} })
    || !live.html.includes(`<title>${esc(draft.title)}</title>`)
    || !tag.includes(` data-theme="${draft.theme}"`)
    || (draft.customerName || null) !== customerOf(live.html)
    || (branded && (colour("wd-brand") !== (draft.brand.primary ? esc(draft.brand.primary) : undefined) || colour("wd-brand-2") !== (draft.brand.secondary ? esc(draft.brand.secondary) : undefined)));
}
