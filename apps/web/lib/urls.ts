import { filled } from "@/lib/env";

declare const own: unique symbol;
/** An address of this site that Allpage made itself: the only kind its mails and messages link to. */
export type OwnUrl = string & { readonly [own]: true };

export function appUrl(path: "" | `/${string}` = ""): OwnUrl {
  const base = (filled(process.env.NEXT_PUBLIC_APP_URL) ?? "http://localhost:3000").replace(/\/$/, "");
  return (base + path) as OwnUrl;
}
export function shareUrl(slug: string, source?: "wa" | "em" | "qr") {
  const base = (filled(process.env.NEXT_PUBLIC_SHARE_ORIGIN) ?? filled(process.env.NEXT_PUBLIC_APP_URL) ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}/p/${slug}${source ? `?s=${source}` : ""}`;
}

/**
 * Whether this is the site search engines should show. A preview on Vercel is not, whatever address it was given. Without
 * VERCEL, where a site runs is not known, so only one with an https address counts: a dev server and a test site have none.
 */
export const isLiveSite = () => (process.env.VERCEL ? process.env.VERCEL_ENV === "production" : appUrl().startsWith("https://"));
