// Server-only: full design documents (themes/<slug>/design.md), kept out of the browser bundle.
import { THEME_DESIGNS } from "./designs.generated";

export const themeDesign = (slug: string): string => THEME_DESIGNS[slug] ?? "";
