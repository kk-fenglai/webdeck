import { isThemeSlug } from "@webdeck/deck";
import { themeCss } from "@webdeck/deck/theme-css";

/** One theme's CSS, for the studio's theme switch (the browser bundle carries no theme CSS). Themes are public. */
export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  if (!isThemeSlug(slug)) return new Response("not found", { status: 404 });
  return new Response(themeCss(slug), { headers: { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
