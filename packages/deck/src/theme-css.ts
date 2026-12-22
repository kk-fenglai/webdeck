// Server only: the CSS of every theme. Browser code fetches one theme's CSS from /api/themes/<slug> instead.
import { THEME_CSS } from "./theme-css.generated";
import { DEFAULT_THEME, isThemeSlug } from "./themes";

/** The theme's CSS, or DEFAULT_THEME's for an unknown slug. */
export const themeCss = (slug: unknown): string => THEME_CSS[isThemeSlug(slug) ? slug : DEFAULT_THEME];
