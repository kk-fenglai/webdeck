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
