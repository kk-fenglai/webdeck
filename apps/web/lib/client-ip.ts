import { createHash, timingSafeEqual } from "node:crypto";
import { filled } from "@/lib/env";
import { isIpAddress } from "@/lib/net/public-fetch";

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Whether our own proxy for visitors in mainland China passed this request on: only it knows PROXY_SECRET. Never while that is not set. */
export function viaProxy(headers: Headers): boolean {
  const secret = filled(process.env.PROXY_SECRET), given = headers.get("x-allpage-proxy");
  return !!secret && !!given && timingSafeEqual(digest(given), digest(secret));
}

/**
 * The address a request came from, as the host in front of the site names it. For counting requests: never stored or logged as it is.
 * Vercel writes both of its headers itself and drops what the visitor sent under these names. Behind our own proxy they hold
 * the proxy's address, and the proxy names the visitor in a header of its own. Behind another server this is the place to change.
 */
export function clientIp(headers: Headers): string | null {
  if (viaProxy(headers)) {
    const visitor = headers.get("x-allpage-visitor") ?? "";
    return isIpAddress(visitor) ? visitor : null;
  }
  return headers.get("x-forwarded-for")?.split(",")[0].trim() || headers.get("x-real-ip")?.trim() || null;
}
