// Coming back from Google or Microsoft: around Auth.js's own answer, who the person is let in as, and where they go when that failed.
import { createHash } from "node:crypto";
import type { JWTPayload } from "jose";
import type { NextRequest } from "next/server";
import { decode, encode } from "next-auth/jwt";
import { CommitUnknown } from "@/lib/errors";
import { loginUrl, safeNext } from "@/lib/next-path";
import { bind, enter } from "./accounts";
import { isOn, providerOf, PROVIDERS, round, type Link, type Provider, type Round } from "./providers";

export const ACCOUNT_PAGE = "/settings/account";

/** Where adding a provider ends. */
export const addedAt = (by: Provider) => `${ACCOUNT_PAGE}?${new URLSearchParams({ saved: "linked", by })}`;

/**
 * What a trip to a provider is for: signing in, or adding the provider to the account whose password was just given. It names the trip's
 * `state`, which Auth.js takes once and from the same browser. Without it nobody is let in, so one that got lost never turns adding into signing in.
 */
export const TRIP_COOKIE = "webdeck_trip";
/** Longer than Auth.js keeps a trip's `state` (15 minutes): bind.test.ts compares the two. */
export const TRIP_SECONDS = 30 * 60;
const digest = (state: string) => createHash("sha256").update(state).digest("base64url");
export const tripFor = (by: Provider, page: URL, link: Link | null) =>
  encode({ token: { by, trip: digest(page.searchParams.get("state")!), ...(link ? { sub: link.user, version: link.version } : {}) }, secret: process.env.AUTH_SECRET!, salt: TRIP_COOKIE, maxAge: TRIP_SECONDS });

async function purposeOf(req: NextRequest, by: Provider, signedIn: () => Promise<{ id: string } | null>): Promise<Round["purpose"]> {
  const token = req.cookies.get(TRIP_COOKIE)?.value, state = req.nextUrl.searchParams.get("state");
  const trip = token && state ? await decode({ token, secret: process.env.AUTH_SECRET!, salt: TRIP_COOKIE }).catch(() => null) : null;
  if (!trip || trip.by !== by || trip.trip !== digest(state!)) return "unknown";
  if (!trip.sub) return "sign-in";
  return (await signedIn())?.id === trip.sub ? { user: trip.sub, version: Number(trip.version) } : "ended";
}

/** The page someone was on their way to, which Auth.js keeps in a cookie. */
function nextOf(req: NextRequest): string {
  const kept = req.cookies.get("__Secure-authjs.callback-url") ?? req.cookies.get("authjs.callback-url"), to = URL.parse(kept?.value ?? "", req.url);
  return safeNext(to && to.pathname + to.search + to.hash);
}

export type Refused = "down" | "cancelled" | "failed" | "unknown" | "no-email" | "other-way" | "ended" | "taken" | "already";
/** Where the reason is read: the account page for someone who was adding a provider there, else the sign-in page. */
function told({ by, next, purpose }: Round, why: Refused): string {
  if (purpose === "ended" || why === "ended") return loginUrl(ACCOUNT_PAGE, { oauth: "ended", by });
  if (typeof purpose === "object" || (purpose === "unknown" && next === addedAt(by))) return `${ACCOUNT_PAGE}?${new URLSearchParams({ link: why, by })}`;
  // signing in the other way leads to where the provider is added, unless they were on their way to something
  return loginUrl(why === "other-way" && next === safeNext(null) ? ACCOUNT_PAGE : next, { oauth: why, by });
}

/** Auth.js asks this once it has checked the provider's answer. True lets them in; an address sends them there instead. */
export async function arrive(by: Provider, claims: unknown): Promise<true | string> {
  const at = round.getStore();
  if (!at) throw new Error("not on the way back from a provider");
  const who = PROVIDERS[by].who(claims as JWTPayload);
  const { purpose } = at;
  if (purpose === "unknown") return told(at, "failed");
  const end = purpose === "ended" ? "ended"
    : await (purpose === "sign-in" ? enter(by, who) : bind(purpose, by, who)).catch((e) => {
      if (e instanceof CommitUnknown) return "unknown" as const;
      throw e;
    });
  return end === "in" || told(at, end);
}

/** Answers for a provider's address under /api/auth; null leaves the request to Auth.js. */
export async function fromProvider(req: NextRequest, authJs: (req: NextRequest) => Promise<Response>, signedIn: () => Promise<{ id: string } | null>): Promise<Response | null> {
  const { pathname, searchParams } = req.nextUrl, [step, name] = pathname.split("/").slice(-2), by = providerOf(name);
  if (!by) return null;
  if (!isOn(by)) return new Response(null, { status: 404 });
  if (step !== "callback") return null;
  const at: Round = { by, next: nextOf(req), purpose: await purposeOf(req, by, signedIn), down: false };
  const answer = await round.run(at, () => authJs(req));
  const to = URL.parse(answer.headers.get("location") ?? "", req.url);
  // Auth.js sends its own errors to its own pages, without the page someone was on their way to
  if (to && !to.pathname.startsWith("/api/auth/") && !(to.pathname === "/login" && to.searchParams.has("error"))) return answer;
  const why = at.down ? "down" : searchParams.get("error") === "access_denied" ? "cancelled" : "failed";
  return new Response(null, { status: 302, headers: { location: new URL(told(at, why), req.url).href, "cache-control": "private, no-store" } });
}
