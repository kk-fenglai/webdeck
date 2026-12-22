/**
 * The way out for a short request to a service WebDeck knows: `ms` covers everything from connecting to the last byte `read`
 * takes, and then the request is broken off. A service that accepts a request and never answers would otherwise be waited for
 * until the host stops the function. Nothing is sent again. whyNoAnswer says why it threw. An address a person typed goes
 * through fetchPublic instead.
 */
export async function fetchWithin<T>(ms: number, url: string, init: Omit<RequestInit, "signal">, read: (r: Response) => Promise<T>): Promise<T> {
  return read(await fetch(url, { ...init, signal: AbortSignal.timeout(ms) }));
}
