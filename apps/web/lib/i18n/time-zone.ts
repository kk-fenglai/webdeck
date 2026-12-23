// The time zone times are shown in: the viewer's. Only their browser knows it, and tells the server in a cookie, so that
// both write the same time. The one place that decides it.

export const TIME_ZONE_COOKIE = "tz";
/** The zone of the visitor's address, which Vercel adds to every request: https://vercel.com/docs/headers/request-headers#x-vercel-ip-timezone */
export const IP_TIME_ZONE_HEADER = "x-vercel-ip-timezone";

/** `name` when it is a zone dates can be written in, else null: it comes from outside, and an unknown one would throw. */
export function parseTimeZone(name: string | null | undefined): string | null {
  if (!name) return null;
  try { new Intl.DateTimeFormat("en", { timeZone: name }); return name; } catch { return null; }
}

/** What the browser said, else the zone of its address, else UTC. */
export const chooseTimeZone = (cookie: string | null | undefined, address: string | null | undefined): string =>
  parseTimeZone(cookie) ?? parseTimeZone(address) ?? "UTC";

export const browserTimeZone = (): string | null => parseTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);

/**
 * Runs in the head, before anything is painted: tells the server this browser's zone, and when the page being opened has
 * times in another one (`written`; null for a page without times), asks for it again unseen. That happens once: a browser
 * whose cookie is right already, or that keeps no cookies, is left alone.
 */
export const timeZoneScript = (written: string | null): string =>
  `(function(){try{var z=Intl.DateTimeFormat().resolvedOptions().timeZone,w=${JSON.stringify(written)},c="${TIME_ZONE_COOKIE}="+z;` +
  `function kept(){return document.cookie.split("; ").indexOf(c)>=0}if(!z||kept())return;` +
  `document.cookie=c+"; path=/; max-age=31536000; samesite=lax";` +
  `if(w&&w!==z&&kept()){document.documentElement.style.visibility="hidden";location.reload()}}catch(e){}})()`;
