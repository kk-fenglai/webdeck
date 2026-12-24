import type { ThemeSlug } from "@webdeck/deck";

/**
 * The themes with a picture in public/themes, made by scripts/theme-thumbs.mjs. The picker draws the others in their own
 * colours. A test compares this list with the folder.
 */
export const THEME_PICTURES: ReadonlySet<ThemeSlug> = new Set<ThemeSlug>([
  "light", "dark", "emerald-editorial", "signal", "monochrome", "blue-professional", "cobalt-grid", "cartesian", "biennale-yellow", "vellum",
]);
