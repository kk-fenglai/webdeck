// Google and Microsoft as this site meets them, for tests: their addresses, their keys, and what a person does on their page. Every
// request the site makes to them is answered here; Auth.js and the site's own code run as they are.
import { createHash, generateKeyPairSync, type KeyObject } from "node:crypto";
import { SignJWT, type JWTPayload } from "jose";

export type Name = "google" | "microsoft";
/** The names Auth.js knows them by, which are in the addresses they send people back to. */
export const ID = { google: "google", microsoft: "microsoft-entra-id" } as const;
export const CLIENT = { google: { id: "google-client", secret: "google-secret" }, microsoft: { id: "microsoft-client", secret: "microsoft-secret" } };
export const COMPANY = "11111111-2222-4333-8444-555555555555", PERSONAL = "9188040d-6c67-4c5b-b112-36a304b66dad";
export const issuerOf = (tid: string) => `https://login.microsoftonline.com/${tid}/v2.0`;
const GOOGLE = "https://accounts.google.com", TEMPLATE = issuerOf("{tenantid}");

type Key = { kid: string; private: KeyObject; jwk: Record<string, unknown> };
const newKey = (kid: string, more: Record<string, unknown> = {}): Key => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { kid, private: privateKey, jwk: { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig", ...more } };
};
const keys = {
  google: newKey("g1"),
  microsoft: newKey("m1", { issuer: TEMPLATE }),
  /** Microsoft's too, but only for tokens of the tenant of personal accounts. */
  personal: newKey("m2", { issuer: issuerOf(PERSONAL) }),
  /** Says it is the key of the same name, and is nobody's. */
  forged: { google: newKey("g1"), microsoft: newKey("m1") },
};

/** How a token is made otherwise than the provider would. */
export type Wrong = { claims?: JWTPayload; key?: "forged" | "personal" | "unknown"; unsigned?: boolean; hmac?: boolean; ownKeys?: boolean };
type Given = { name: Name; challenge: string | null; nonce: string | null; redirectUri: string; claims: JWTPayload; wrong: Wrong; used: boolean };
const codes = new Map<string, Given>();
/** What the site asked for, address by address. */
export const asked: string[] = [];

/** Both as they answered on 2026-12-29. Microsoft's does not say that it takes PKCE, and its common address names the issuer with a placeholder. */
const MS = "https://login.microsoftonline.com";
const discovery = (tenant: string | null) => (tenant === null
  ? { issuer: GOOGLE, authorization_endpoint: `${GOOGLE}/o/oauth2/v2/auth`, token_endpoint: "https://oauth2.googleapis.com/token", jwks_uri: "https://www.googleapis.com/oauth2/v3/certs", userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo", code_challenge_methods_supported: ["plain", "S256"] }
  : { issuer: tenant === "common" ? TEMPLATE : issuerOf(tenant), authorization_endpoint: `${MS}/${tenant}/oauth2/v2.0/authorize`, token_endpoint: `${MS}/${tenant}/oauth2/v2.0/token`, jwks_uri: `${MS}/${tenant}/discovery/v2.0/keys`, userinfo_endpoint: "https://graph.microsoft.com/oidc/userinfo" });

/** What stands in for an answer, address by address: a provider that is down, slow or talks nonsense. */
export const instead = new Map<RegExp, () => Promise<Response>>();

/** The provider's answer to a request of the site, or null for an address that is not theirs. */
export async function answers(address: string, body: URLSearchParams, headers: Headers): Promise<Response | null> {
  const { origin, pathname, hostname } = new URL(address);
  if (origin !== MS && origin !== GOOGLE && !hostname.endsWith(".googleapis.com")) return null;
  asked.push(address);
  for (const [at, answer] of instead) if (at.test(address)) return answer();
  if (address === "https://oauth2.googleapis.com/token") return token("google", body, headers);
  if (address === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [keys.google.jwk] });
  if (address === `${GOOGLE}/.well-known/openid-configuration`) return Response.json(discovery(null));
  if (address === `${MS}/common/oauth2/v2.0/token`) return token("microsoft", body, headers);
  if (address === `${MS}/common/discovery/v2.0/keys`) return Response.json({ keys: [keys.microsoft.jwk, keys.personal.jwk] });
  const tenant = origin === MS && /^\/([\w-]+)\/v2\.0\/\.well-known\/openid-configuration$/.exec(pathname)?.[1];
  return tenant ? Response.json(discovery(tenant)) : Response.json({ error: "not_found" }, { status: 404 });
}

async function token(name: Name, body: URLSearchParams, headers: Headers): Promise<Response> {
  const no = (error: string) => Response.json({ error }, { status: 400 });
  const given = codes.get(body.get("code") ?? "");
  const basic = Buffer.from((headers.get("authorization") ?? "").replace(/^Basic /, ""), "base64").toString();
  if (basic !== `${CLIENT[name].id}:${CLIENT[name].secret}`) return no("invalid_client");
  if (!given || given.name !== name || given.used || given.redirectUri !== body.get("redirect_uri")) return no("invalid_grant");
  if (!given.challenge || createHash("sha256").update(body.get("code_verifier") ?? "").digest("base64url") !== given.challenge) return no("invalid_grant");
  given.used = true;
  const { wrong } = given, now = Math.floor(Date.now() / 1000);
  const claims = { aud: CLIENT[name].id, iat: now, nbf: now, exp: now + 3600, ...(given.nonce ? { nonce: given.nonce } : {}), ...given.claims, ...wrong.claims };
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const key = wrong.key === "forged" ? keys.forged[name] : wrong.key === "personal" ? keys.personal : keys[name];
  const jwk = keys.forged[name].jwk;
  const idToken = wrong.hmac ? await new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(CLIENT[name].secret))
    : wrong.ownKeys ? await new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "own", jku: "https://evil.example/keys", jwk: jwk as never }).sign(keys.forged[name].private)
    : wrong.unsigned ? `${part({ alg: "none" })}.${part(claims)}.`
    : await new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: wrong.key === "unknown" ? "nobody" : key.kid }).sign(key.private);
  return Response.json({ access_token: "their-access-token", refresh_token: "their-refresh-token", token_type: "Bearer", expires_in: 3600, scope: "openid email profile", id_token: idToken });
}

export type Person = { sub: string; email?: string; name?: string; verified?: boolean; hd?: string; tid?: string };
/** What the provider says about a person, in its own words. */
const claimsOf = (name: Name, p: Person): JWTPayload => (name === "google"
  ? { iss: GOOGLE, sub: p.sub, email: p.email, email_verified: p.verified ?? true, name: p.name, picture: "https://lh3.googleusercontent.com/a/face", ...(p.hd ? { hd: p.hd } : {}) }
  : { iss: issuerOf(p.tid ?? COMPANY), sub: `pairwise-${p.sub}`, oid: p.sub, tid: p.tid ?? COMPANY, email: p.email, preferred_username: p.email, name: p.name });

/** A person agrees on the page the site sent them to. The address they are sent back to. */
export function agrees(page: URL, person: Person, wrong: Wrong = {}): URL {
  const name: Name = page.origin === GOOGLE ? "google" : "microsoft", q = page.searchParams, code = crypto.randomUUID();
  codes.set(code, { name, challenge: q.get("code_challenge_method") === "S256" ? q.get("code_challenge") : null, nonce: q.get("nonce"), redirectUri: q.get("redirect_uri")!, claims: claimsOf(name, person), wrong, used: false });
  const back = new URL(q.get("redirect_uri")!);
  back.searchParams.set("state", q.get("state") ?? "");
  back.searchParams.set("code", code);
  return back;
}
/** They press Cancel there. */
export function cancels(page: URL): URL {
  const back = new URL(page.searchParams.get("redirect_uri")!);
  back.searchParams.set("state", page.searchParams.get("state") ?? "");
  back.searchParams.set("error", "access_denied");
  return back;
}
