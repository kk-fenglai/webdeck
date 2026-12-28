import type { ReactNode } from "react";
import { prerender } from "react-dom/static";

/** The HTML of server components, with async ones inside them, which renderToStaticMarkup cannot render. */
export async function markup(node: ReactNode) {
  const { prelude } = await prerender(node);
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}
