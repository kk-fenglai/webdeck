/** What a deck is: slides (laid out by a theme, one slide at a time) or a free page (one HTML page the AI draws). */
export type DeckKind = "slides" | "page";

/**
 * Kind values written before the slides merge; they read as slides until the migration that rewrites them.
 * Delete this list with that migration.
 */
const LEGACY_SLIDES = ["report", "proposal"] as const;

/** Every stored kind value that means slides, for `inArray(decks.kind, SLIDES_KINDS)`. */
export const SLIDES_KINDS = ["slides", ...LEGACY_SLIDES] as DeckKind[];
export const isSlides = (kind: string): boolean => (SLIDES_KINDS as string[]).includes(kind);
