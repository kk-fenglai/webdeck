/** Request header with the page being asked for: proxy.ts sets it, requireMembership() reads it to come back after sign-in. */
export const PATH_HEADER = "x-webdeck-path";

const HOME = "/home";
const HERE = "http://same.site";

/** The page to open after signing in: a path on this site, or /home for anything else. */
export function safeNext(v: unknown): string {
  const s = String(v ?? "");
  if (!s.startsWith("/") || s.startsWith("//")) return HOME;
  try {
    const u = new URL(s, HERE);
    // "/.//host" is on this site until it is normalized: the path left over, "//host", is another site to a browser
    return u.origin === HERE && !u.pathname.startsWith("//") ? u.pathname + u.search + u.hash : HOME;
  } catch {
    return HOME;
  }
}

/** Auth.js expands a relative callback to an absolute URL. Trust only the configured site. */
export function safeCallback(v: unknown, site: string): string {
  if (typeof v !== "string" || /[\\\s]/.test(v)) return HOME;
  if (v.startsWith("/")) return safeNext(v);
  try {
    if (!/^https?:\/\/[^/]/i.test(v)) return HOME;
    const url = new URL(v);
    if (url.origin !== new URL(site).origin || url.username || url.password) return HOME;
    return safeNext(url.pathname + url.search + url.hash);
  } catch {
    return HOME;
  }
}

/** /login, carrying `next` when it is not where signing in leads anyway. */
export function loginUrl(next: unknown, params: Record<string, string> = {}): `/login${string}` {
  const to = safeNext(next);
  const q = new URLSearchParams({ ...params, ...(to !== HOME ? { next: to } : {}) }).toString();
  return `/login${q ? `?${q}` : ""}`;
}

/** Where someone without a space makes one, carrying `next` like loginUrl: an AI app may have sent them here to connect. */
export function onboardingUrl(next: unknown): string {
  const to = safeNext(next);
  return to === HOME ? "/onboarding" : `/onboarding?${new URLSearchParams({ next: to })}`;
}
