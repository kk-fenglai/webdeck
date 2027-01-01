// Google and Microsoft as ways to sign in: what they are asked for, how their answer is checked, and who it says someone is. The
// steps in between are Auth.js's own. It checks state, PKCE, nonce, issuer, audience and expiry, but not who signed the token.
import { AsyncLocalStorage } from "node:async_hooks";
import { createLocalJWKSet, decodeJwt, jwtVerify, type JWK, type JWTPayload } from "jose";
import { customFetch } from "next-auth";
import Google from "next-auth/providers/google";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import { isEmail, normalizeEmail } from "@/lib/account";
import { atOwnAddress } from "@/lib/connect/request";
import { filled } from "@/lib/env";
import { fetchWithin } from "@/lib/net/fetch-within";

/** Someone as a provider knows them. `id` never changes; the email can, and `proven` says whether it is certainly theirs today. */
export type Identity = { id: string; name: string | null; email: string | null; proven: boolean };

const GUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const textIn = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const MICROSOFT = "https://login.microsoftonline.com";

/** `authJs`: the name Auth.js has for it, which is also in the address people come back to. `keys`: the only place its keys are taken from. */
export const PROVIDERS = {
  google: {
    name: "Google", authJs: "google", origin: "https://accounts.google.com", keys: "https://www.googleapis.com/oauth2/v3/certs",
    env: () => ({ clientId: filled(process.env.GOOGLE_CLIENT_ID), clientSecret: filled(process.env.GOOGLE_CLIENT_SECRET) }),
    signs: (_key: JWK, claims: JWTPayload) => claims.iss === "https://accounts.google.com",
    who(claims: JWTPayload): Identity {
      if (!textIn(claims.sub)) throw new Error("no sub");
      const email = textIn(claims.email).toLowerCase();
      // Google speaks for the mailbox only at gmail.com and in a company's own Google Workspace (hd):
      // https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
      return { ...said(claims), id: claims.sub!, proven: claims.email_verified === true && (email.endsWith("@gmail.com") || !!textIn(claims.hd)) };
    },
  },
  microsoft: {
    name: "Microsoft", authJs: "microsoft-entra-id", origin: MICROSOFT, keys: `${MICROSOFT}/common/discovery/v2.0/keys`,
    env: () => ({ clientId: filled(process.env.MICROSOFT_CLIENT_ID), clientSecret: filled(process.env.MICROSOFT_CLIENT_SECRET) }),
    // Every tenant has an issuer of its own, and a key names whose tokens it signs: any tenant's, or one tenant's only.
    // https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens#validate-the-issuer
    signs: (key: JWK & { issuer?: unknown }, claims: JWTPayload) => GUID.test(textIn(claims.tid)) && claims.iss === `${MICROSOFT}/${claims.tid}/v2.0` && textIn(key.issuer).replace("{tenantid}", textIn(claims.tid)) === claims.iss,
    who(claims: JWTPayload): Identity {
      const { tid, oid } = claims;
      if (!GUID.test(textIn(tid)) || !GUID.test(textIn(oid))) throw new Error("no tid or oid");
      // Not `sub`: it is another one for every registration of the app. The email "isn't guaranteed to be correct":
      // https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference
      return { ...said(claims), id: `${tid}.${oid}`.toLowerCase(), proven: false };
    },
  },
} as const;
export type Provider = keyof typeof PROVIDERS;
export const ALL = Object.keys(PROVIDERS) as Provider[];

function said(claims: JWTPayload): Pick<Identity, "name" | "email"> {
  const email = normalizeEmail(textIn(claims.email));
  return { name: textIn(claims.name) || null, email: isEmail(email) ? email : null };
}

export const providerOf = (authJs: unknown): Provider | null => ALL.find((by) => PROVIDERS[by].authJs === authJs) ?? null;
export const isOn = (by: Provider): boolean => Object.values(PROVIDERS[by].env()).every(Boolean);
/** The provider a form names, if people can sign in with it here. Only at the site's own address: a provider sends nobody back to another. */
export const offered = (headers: Headers): Provider[] => (atOwnAddress(headers) ? ALL.filter(isOn) : []);

/** Whose account a provider is to be added to, and the sign-in they asked for it with. */
export type Link = { user: string; version: number };
/** One return from a provider, while it is being answered. `purpose`: `ended` when who was adding it is no longer signed in, `unknown` when nothing says what the trip was for. */
export type Round = { by: Provider; next: string; purpose: "sign-in" | Link | "ended" | "unknown"; down: boolean };
export const round = new AsyncLocalStorage<Round>();

const ANSWER_WITHIN_MS = 5_000;
/** Every request to a provider. The round is told when there was no answer. */
async function ask(url: string, init: RequestInit = {}): Promise<Response> {
  const down = () => { const at = round.getStore(); if (at) at.down = true; };
  try {
    const answer = await fetchWithin(ANSWER_WITHIN_MS, url, init, async (r) => new Response(await r.arrayBuffer(), { status: r.status, headers: r.headers }));
    if (answer.status >= 500 || answer.status === 429) down();
    return answer;
  } catch (e) {
    down();
    throw e;
  }
}

/** Throws unless the provider signed this token, with a key that may sign for the issuer it names, and it says who someone is. */
async function checkSigned(by: Provider, token: unknown): Promise<void> {
  const { keys, signs, who } = PROVIDERS[by], claims = decodeJwt(String(token));
  const all = await (await ask(keys)).json() as { keys: JWK[] };
  const { payload } = await jwtVerify(String(token), createLocalJWKSet({ keys: all.keys.filter((key) => signs(key, claims)) }), { algorithms: ["RS256"] });
  who(payload);
}

/** The settings Auth.js gets, for the providers whose variables are filled in. */
export const authJsProviders = () => ALL.filter(isOn).map((by) => {
  const { env, who } = PROVIDERS[by];
  const settings = {
    ...env() as { clientId: string; clientSecret: string },
    checks: ["pkce" as const, "state" as const, "nonce" as const],
    authorization: { params: { scope: "openid email profile", prompt: "select_account" } },
    // before Auth.js reads anything out of the token; an answer without one is an error that it reports itself
    token: { conform: async (r: Response) => { if (r.ok) await checkSigned(by, (await r.json()).id_token); } },
    profile: (claims: object) => { const { id, name, email } = who(claims as JWTPayload); return { id, name, email }; },
    account: () => ({}),
  };
  if (by === "google") return Google({ ...settings, [customFetch]: (url, init) => ask(String(url), init) });
  // Auth.js puts the token's tenant in the place of "common" in the issuer, once checkSigned has found it to be one
  return { ...MicrosoftEntraID({ ...settings, issuer: `${MICROSOFT}/common/v2.0` }), [customFetch]: async (url: string | URL | Request, init?: RequestInit) => {
    const answer = await ask(String(url), init);
    if (!String(url).endsWith("/common/v2.0/.well-known/openid-configuration") || !answer.ok) return answer;
    const about = await answer.json() as { issuer: string };
    return Response.json({ ...about, issuer: about.issuer.replace("{tenantid}", "common") });
  } };
});
