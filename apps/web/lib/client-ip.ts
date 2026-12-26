/**
 * The address a request came from, as the host in front of the site names it. For counting requests: never stored or logged as it is.
 * Vercel writes both headers itself and drops what the visitor sent under these names. Behind another server this is the place to change.
 */
export const clientIp = (headers: Headers): string | null =>
  headers.get("x-forwarded-for")?.split(",")[0].trim() || headers.get("x-real-ip")?.trim() || null;
