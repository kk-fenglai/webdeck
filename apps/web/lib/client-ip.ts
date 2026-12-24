/** The address a request came from, as the host in front of the site names it. For counting requests: never stored or logged as it is. */
export const clientIp = (headers: Headers): string | null =>
  headers.get("x-forwarded-for")?.split(",")[0].trim() || headers.get("x-real-ip")?.trim() || null;
