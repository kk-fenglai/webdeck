import type { ThemeSlug } from "@webdeck/deck";
import type { Lang } from "@/lib/i18n/core";

/**
 * The themes with a picture in public/themes (zh) and public/themes/en (en), made by scripts/theme-thumbs.mjs.
 * The picker draws the others in their own colours. A test compares this list with both folders.
 */
export const THEME_PICTURES: ReadonlySet<ThemeSlug> = new Set<ThemeSlug>([
  "light", "dark", "emerald-editorial", "signal", "monochrome", "blue-professional", "cobalt-grid", "cartesian", "biennale-yellow", "vellum",
]);

export const themePictureSrc = (slug: ThemeSlug, lang: Lang) => (lang === "en" ? `/themes/en/${slug}.jpg` : `/themes/${slug}.jpg`);
