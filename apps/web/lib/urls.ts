import { filled } from "@/lib/env";

export function appUrl(path = "") {
  const base = (filled(process.env.NEXT_PUBLIC_APP_URL) ?? "http://localhost:3000").replace(/\/$/, "");
  return base + path;
}
export function shareUrl(slug: string, source?: "wa" | "em" | "qr") {
  const base = (filled(process.env.NEXT_PUBLIC_SHARE_ORIGIN) ?? filled(process.env.NEXT_PUBLIC_APP_URL) ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}/p/${slug}${source ? `?s=${source}` : ""}`;
}
