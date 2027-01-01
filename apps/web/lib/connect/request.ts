// What an AI app asks for when it sends someone to /connect, and how it is answered.
import { appUrl } from "@/lib/urls";
import type { Client } from "./clients";

/** Who signs people in here, as the apps know us. It is in every answer, so that an app never takes ours for another site's. */
export const issuer = (): string => appUrl();
/** The one address that tokens from here work at. */
export const resource = (): string => appUrl("/api/mcp");

/**
 * Whether a request came to the address this site goes by, and not to another one that leads here too. An app holds the address
 * it was given against the one its tokens are for, so signing in works at this one alone.
 */
export function atOwnAddress(headers: Headers): boolean {
  const host = (headers.get("x-forwarded-host") ?? headers.get("host"))?.split(",")[0].trim().toLowerCase();
  return !host || host === new URL(issuer()).host;
}

/** Whether a page of this site sent the request. A browser names the sender in every POST, and no page can change that. */
export function fromOurPage(headers: Headers): boolean {
  const host = (headers.get("x-forwarded-host") ?? headers.get("host"))?.split(",")[0].trim().toLowerCase();
  return !!host && URL.parse(headers.get("origin") ?? "")?.host === host;
}

/** What a request without a valid token is told: where to read how to sign in. `had`: it came with one, which does not count or no longer does. */
export const signInHere = (had: boolean) => `Bearer ${had ? 'error="invalid_token", ' : ""}resource_metadata="${appUrl("/.well-known/oauth-protected-resource/api/mcp")}"`;

export const FIELDS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "resource"] as const;
export type Asked = Partial<Record<(typeof FIELDS)[number], string>>;

/** The fields of a request, or null when one is there twice: then nobody can say which one counts. */
export function readAsked(params: Record<string, unknown>): Asked | null {
  const asked: Asked = {};
  for (const name of FIELDS) {
    const value = params[name];
    if (value === undefined) continue;
    if (typeof value !== "string") return null;
    asked[name] = value;
  }
  return asked;
}

/** The same request as an address of this site, to come back to after signing in. */
export const connectPath = (asked: Asked): `/${string}` => `/connect?${new URLSearchParams(asked as Record<string, string>)}`;

/** The error to send back to the app, or null. That the app and the address are right is known by then. */
export function refusedBecause(asked: Asked): "unsupported_response_type" | "invalid_request" | "invalid_target" | null {
  if (asked.response_type !== "code") return "unsupported_response_type";
  if (asked.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(asked.code_challenge ?? "")) return "invalid_request";
  return asked.resource === resource() ? null : "invalid_target";
}

/** The app's address with the answer in it, and what the app sent along, as it was. */
export function answerTo(client: Client, asked: Asked, answer: { code: string } | { error: string }): string {
  const to = new URL(client.redirectUri);
  for (const [name, value] of Object.entries(answer)) to.searchParams.set(name, value);
  if (asked.state !== undefined) to.searchParams.set("state", asked.state);
  to.searchParams.set("iss", issuer());
  return to.href;
}
