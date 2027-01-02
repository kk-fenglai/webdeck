// Fetching a URL someone typed, from the server. The server sits inside a network the person typing may not be in,
// so only public addresses are fetched: the address is checked when the socket connects, on every redirect hop.
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { UserError } from "@/lib/errors";
import { msg } from "@/lib/i18n/errors";

/** The URL is not one this server will fetch. The reason is shown to the person who gave the URL. */
export class UrlRefused extends UserError {}

/** Whether `text` is one IP address and nothing else. */
export const isIpAddress = (text: string): boolean => isIP(text) !== 0;

const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) NOT_PUBLIC.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 127], ["64:ff9b::", 96], ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) NOT_PUBLIC.addSubnet(net, bits, "ipv6");

/**
 * Whether an IP address is on the public internet. Loopback, private ranges, link-local (cloud metadata lives
 * there), carrier-grade NAT (Tailscale lives there), NAT64, multicast and reserved ranges are not. An IPv4 address
 * written as IPv6 is judged as the IPv4 address it is.
 */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (!family) return false;
  return !NOT_PUBLIC.check(ip, family === 4 ? "ipv4" : "ipv6");
}

type Resolve = (hostname: string) => Promise<LookupAddress[]>;
const resolveAll: Resolve = (hostname) =>
  new Promise((done, fail) => dnsLookup(hostname, { all: true }, (err, found) => (err ? fail(err) : done(found))));

export type Fetched = { url: string; status: number; contentType: string | null; disposition: string | null; data: Uint8Array };
export type FetchOptions = {
  maxBytes: number; timeoutMs?: number;
  /** How many redirects to follow; five unless said. */
  maxHops?: number;
  /** Replaced in tests. */
  resolve?: Resolve; isPublic?: (ip: string) => boolean;
};

const MAX_HOPS = 5;
const REFUSED = msg("url.private");

/**
 * GETs a public http(s) URL and returns the body, following up to five redirects, or `maxHops`. Throws UrlRefused when the URL,
 * or anything it redirects to, is not http(s) or resolves to an address that is not public. A name that resolves
 * to several addresses is refused if any of them is not public, and the socket connects only to an address that
 * was checked, so a name cannot answer differently between the check and the connection.
 */
export async function fetchPublic(url: string, opts: FetchOptions): Promise<Fetched> {
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 20_000);
  let current = url;
  for (let hop = 0; hop <= (opts.maxHops ?? MAX_HOPS); hop++) {
    const r = await get(current, opts, signal);
    if (!r.location) return { url: current, status: r.status, contentType: r.contentType, disposition: r.disposition, data: r.data };
    current = new URL(r.location, current).href;
  }
  throw new UrlRefused(msg("url.redirects"));
}

type Hop = Omit<Fetched, "url"> & { location: string | null };

function get(url: string, opts: FetchOptions, signal: AbortSignal): Promise<Hop> {
  const isPublic = opts.isPublic ?? isPublicAddress;
  const resolve = opts.resolve ?? resolveAll;
  let u: URL;
  try { u = new URL(url); } catch { return Promise.reject(new UrlRefused(msg("url.invalid"))); }
  if (u.protocol !== "http:" && u.protocol !== "https:") return Promise.reject(new UrlRefused(msg("url.notHttp")));
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublic(host)) return Promise.reject(new UrlRefused(REFUSED));

  const tooBig = () => new UrlRefused(msg("url.tooBig", { n: Math.round(opts.maxBytes / 1024 / 1024) }));
  return new Promise<Hop>((done, fail) => {
    const req = (u.protocol === "https:" ? https : http).get(u, {
      signal, agent: false,
      headers: { "user-agent": "AllpageBot/1.0", "accept-encoding": "identity" },
      lookup: (hostname, options, cb) => {
        resolve(hostname).then((found) => {
          if (!found.length || found.some((a) => !isPublic(a.address))) throw new UrlRefused(REFUSED);
          const all = typeof options === "object" && options.all;
          if (all) (cb as (e: null, a: LookupAddress[]) => void)(null, found);
          else cb(null, found[0].address, found[0].family);
        }).catch((e) => cb(e, "", 0));
      },
    }, (res) => {
      const status = res.statusCode ?? 0;
      const header = (name: string) => { const v = res.headers[name]; return (Array.isArray(v) ? v[0] : v) ?? null; };
      const location = status >= 300 && status < 400 ? header("location") : null;
      if (location) { res.resume(); done({ status, location, contentType: null, disposition: null, data: new Uint8Array() }); return; }
      if (Number(header("content-length")) > opts.maxBytes) { req.destroy(); fail(tooBig()); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > opts.maxBytes) { req.destroy(); fail(tooBig()); return; }
        chunks.push(c);
      });
      res.on("end", () => done({ status, location: null, contentType: header("content-type"), disposition: header("content-disposition"), data: new Uint8Array(Buffer.concat(chunks)) }));
      res.on("error", (e) => fail(new UserError(msg("url.unopened"), { cause: e })));
    });
    req.on("error", (e) => fail(e instanceof UserError ? e : new UserError(msg(signal.aborted ? "url.slow" : "url.unopened"), { cause: e })));
  });
}
