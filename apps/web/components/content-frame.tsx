import type { IframeHTMLAttributes, Ref } from "react";
import type { SealedHtml } from "@/lib/slides/seal";

/**
 * The only iframe in the app (lint rule made-content). `src` is a route of WebDeck's that answers through
 * lib/html-response. `srcDoc` shares the origin of the page it is in, so it takes only what sealSlides returned.
 */
export function ContentFrame(props: Omit<IframeHTMLAttributes<HTMLIFrameElement>, "srcDoc"> & { ref?: Ref<HTMLIFrameElement>; title: string } & ({ src: string; srcDoc?: undefined } | { src?: undefined; srcDoc: SealedHtml })) {
  return <iframe {...props} />;
}
