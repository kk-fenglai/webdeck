// An AI app as this site meets it, for tests: its document, the person who lets it in, and what it does with its tokens. The
// site's own page, action and routes answer it. Imported after ../db/test-db and ../test-session.
import { createHash } from "node:crypto";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { mock } from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NextRequest } from "next/server";
import { actAs, form } from "../test-session";

export const SITE = "https://allpage.example";
export const RESOURCE = `${SITE}/api/mcp`;
export const CLAUDE = { id: "https://claude.ai/oauth/mcp-oauth-client-metadata", back: "https://claude.ai/api/mcp/auth_callback" };
export const CLAUDE_CODE = { id: "https://claude.ai/oauth/claude-code-client-metadata", back: "http://localhost:51234/callback" };
export const CHATGPT = { id: "https://chatgpt.com/oauth/client.json", back: "https://chatgpt.com/connector_platform_oauth_redirect" };
const DOCUMENTS: Record<string, object> = {
  [CLAUDE.id]: { client_id: CLAUDE.id, client_name: "Claude", redirect_uris: [CLAUDE.back] },
  [CLAUDE_CODE.id]: { client_id: CLAUDE_CODE.id, client_name: "Claude Code", redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"] },
  [CHATGPT.id]: { client_id: CHATGPT.id, client_name: "ChatGPT", redirect_uris: [CHATGPT.back] },
};

/** Every https address is answered by `answer`, from this computer, and none leaves it. Returns what was asked for, and how to stop. */
export async function internet(answer: http.RequestListener) {
  const asked: string[] = [], server = http.createServer(answer);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const get = mock.method(https, "get", ((url: URL, options: http.RequestOptions, got: (res: http.IncomingMessage) => void) => {
    asked.push(url.href);
    return http.get(`http://127.0.0.1:${port}${url.pathname}`, { signal: options.signal, agent: false, headers: { ...options.headers as object, "x-for": url.href } }, got);
  }) as never);
  return { asked, stop: () => { get.mock.restore(); server.closeAllConnections(); server.close(); } };
}
/** The three apps' documents, as they stand on the internet. */
export const documents: http.RequestListener = (req, res) => {
  const doc = DOCUMENTS[String(req.headers["x-for"])];
  res.writeHead(doc ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(doc ?? {}));
};

export const VERIFIER = "v".repeat(43), CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
export type Fields = Record<string, string>;
export const asks = (app: { id: string; back: string }, more: Fields = {}): Fields => ({
  response_type: "code", client_id: app.id, redirect_uri: app.back, code_challenge: CHALLENGE, code_challenge_method: "S256", state: "st-1234567890", resource: RESOURCE, ...more,
});
export const without = (fields: Fields, ...names: string[]): Fields => Object.fromEntries(Object.entries(fields).filter(([name]) => !names.includes(name)));

/** The browser of a person: who is signed in there, or the cookie it holds. */
export type Browser = { user?: string; session?: string; space?: string; lang?: "zh" | "en" };
const at = <T>({ user = "", session, space, lang = "zh" }: Browser, run: () => Promise<T>) => actAs(user, run, { session, cookies: { lang, ...(space ? { webdeck_space: space } : {}) } });
const html = (node: unknown) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, node as ReactNode));

/** Opens /connect: the page, or where the browser is sent. */
export async function open(who: Browser, params: Record<string, string | string[]>): Promise<{ page: string; to?: URL }> {
  const { default: Connect } = await import("../../app/connect/page");
  const { value, to } = await at(who, () => Connect({ searchParams: Promise.resolve(params) }));
  return { page: value ? html(value) : "", to };
}
/** Presses Allow: where the browser is sent. */
export async function allows(who: Browser, fields: Fields, space = "a"): Promise<URL> {
  const { allow } = await import("../../app/connect/actions");
  return (await at(who, () => allow(form({ ...fields, space })))).to!;
}
export const codeIn = (to: URL) => to.searchParams.get("code")!;

export type Got = { status: number; body: Record<string, string>; headers: Headers };
const posted = (path: string, body: BodyInit, headers: Fields = {}) => new NextRequest(`${SITE}${path}`, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "203.0.113.7", ...headers } });
export async function tokenRoute(body: string, headers?: Fields): Promise<Got> {
  const { POST } = await import("../../app/api/connect/token/route");
  const res = await POST(posted("/api/connect/token", body, headers));
  return { status: res.status, body: await res.json(), headers: res.headers };
}
export const trade = (code: string, app: { id: string; back: string } = CLAUDE, more: Fields = {}, headers?: Fields) =>
  tokenRoute(String(new URLSearchParams({ grant_type: "authorization_code", code, client_id: app.id, redirect_uri: app.back, code_verifier: VERIFIER, resource: RESOURCE, ...more })), headers);
export const renew = (token: string, app: { id: string } = CLAUDE, more: Fields = {}, headers?: Fields) =>
  tokenRoute(String(new URLSearchParams({ grant_type: "refresh_token", refresh_token: token, client_id: app.id, ...more })), headers);
export async function revoke(token: string): Promise<number> {
  const { POST } = await import("../../app/api/connect/revoke/route");
  return (await POST(posted("/api/connect/revoke", String(new URLSearchParams({ token }))))).status;
}

/** Lets `app` in as this person, and gets its tokens. */
export async function connected(who: Browser = { user: "lin" }, app = CLAUDE, space = "a"): Promise<{ access: string; refresh: string }> {
  const { body } = await trade(codeIn(await allows(who, asks(app), space)), app);
  return { access: body.access_token, refresh: body.refresh_token };
}
/** What the app gets from Allpage with this token. `host`: at another address that leads to the same site. */
export async function calls(token: string | null, method = "tools/list", params?: object, host?: Fields) {
  const { POST } = await import("../../app/api/mcp/route");
  const res = await POST(new NextRequest(RESOURCE, { method: "POST", headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...host }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
  return { status: res.status, headers: res.headers, body: await res.json() };
}
export const tool = async (token: string, name: string, args: object = {}) => {
  const { result } = (await calls(token, "tools/call", { name, arguments: args })).body;
  return { failed: !!result.isError, text: result.content[0].text as string };
};
