// Coming back from Google or Microsoft: around Auth.js's own answer, who the person is let in as, and where they go when that failed.
import { createHash } from "node:crypto";
import type { JWTPayload } from "jose";
import type { NextRequest } from "next/server";
import { decode, encode } from "next-auth/jwt";
import { loginUrl, safeNext } from "@/lib/next-path";
import { bind, enter } from "./accounts";
import { isOn, providerOf, PROVIDERS, round, type Provider, type Round } from "./providers";

export const ACCOUNT_PAGE = "/settings/account";

/**
 * Leave to add a provider to an account, given for a password on the account page. It counts for one trip only: it names the trip's
 * `state`, which Auth.js takes once and from the same browser.
 */
export const LINK_COOKIE = "webdeck_link";
export const LINK_SECONDS = 10 * 60;
const digest = (state: string) => createHash("sha256").update(state).digest("base64url");
export const linkLeave = (user: string, version: number, by: Provider, trip: URL) =>
  encode({ token: { sub: user, version, by, trip: digest(trip.searchParams.get("state")!) }, secret: process.env.AUTH_SECRET!, salt: LINK_COOKIE, maxAge: LINK_SECONDS });

async function linkOf(req: NextRequest, by: Provider, signedIn: () => Promise<{ id: string } | null>): Promise<Round["link"]> {
  const token = req.cookies.get(LINK_COOKIE)?.value, state = req.nextUrl.searchParams.get("state");
  if (!token || !state) return null;
  const leave = await decode({ token, secret: process.env.AUTH_SECRET!, salt: LINK_COOKIE }).catch(() => null);
  if (!leave?.sub || leave.by !== by || leave.trip !== digest(state)) return null;
  return (await signedIn())?.id === leave.sub ? { user: leave.sub, version: Number(leave.version) } : "ended";
}

/** The page someone was on their way to, which Auth.js keeps in a cookie. */
function nextOf(req: NextRequest): string {
  const kept = req.cookies.get("__Secure-authjs.callback-url") ?? req.cookies.get("authjs.callback-url"), to = URL.parse(kept?.value ?? "", req.url);
  return safeNext(to && to.pathname + to.search + to.hash);
}

export type Refused = "down" | "cancelled" | "failed" | "no-email" | "other-way" | "ended" | "taken" | "already";
/** Where the reason is read: the account page for someone who was adding a provider there, else the sign-in page. */
function told({ by, next, link }: Round, why: Refused): string {
  if (link === "ended" || why === "ended") return loginUrl(ACCOUNT_PAGE, { oauth: "ended", by });
  if (link) return `${ACCOUNT_PAGE}?${new URLSearchParams({ link: why, by })}`;
  // signing in the other way leads to where the provider is added, unless they were on their way to something
  return loginUrl(why === "other-way" && next === safeNext(null) ? ACCOUNT_PAGE : next, { oauth: why, by });
}

/** Auth.js asks this once it has checked the provider's answer. True lets them in; an address sends them there instead. */
export async function arrive(by: Provider, claims: unknown): Promise<true | string> {
  const at = round.getStore();
  if (!at) throw new Error("not on the way back from a provider");
  const who = PROVIDERS[by].who(claims as JWTPayload);
  const end = at.link === "ended" ? "ended" : at.link ? await bind(at.link, by, who) : await enter(by, who);
  return end === "in" || told(at, end);
}

/** Answers for a provider's address under /api/auth; null leaves the request to Auth.js. */
export async function fromProvider(req: NextRequest, authJs: (req: NextRequest) => Promise<Response>, signedIn: () => Promise<{ id: string } | null>): Promise<Response | null> {
  const { pathname, searchParams } = req.nextUrl, [step, name] = pathname.split("/").slice(-2), by = providerOf(name);
  if (!by) return null;
  if (!isOn(by)) return new Response(null, { status: 404 });
  if (step !== "callback") return null;
  const at: Round = { by, next: nextOf(req), link: await linkOf(req, by, signedIn), down: false };
  const answer = await round.run(at, () => authJs(req));
  const to = URL.parse(answer.headers.get("location") ?? "", req.url);
  // Auth.js sends its own errors to its own pages, without the page someone was on their way to
  if (to && !to.pathname.startsWith("/api/auth/") && !(to.pathname === "/login" && to.searchParams.has("error"))) return answer;
  const why = at.down ? "down" : searchParams.get("error") === "access_denied" ? "cancelled" : "failed";
  return new Response(null, { status: 302, headers: { location: new URL(told(at, why), req.url).href, "cache-control": "private, no-store" } });
}
