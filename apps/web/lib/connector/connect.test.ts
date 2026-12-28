// An AI app that knows nothing of Allpage but what the settings show: an address and one header.
import { actAs } from "../test-session";
import { migrated } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NextRequest } from "next/server";
import { decodeEntities } from "@webdeck/deck";
import { ApiTokens, NewToken } from "@/components/api-tokens";
import { db } from "../db";
import { apiTokens, connections, connectionSecrets, members, orgs, users } from "../db/schema";
import { appUrl } from "../urls";

let tokens: typeof import("../../app/(admin)/settings/token-actions"), Account: typeof import("../../app/(admin)/settings/account/page").default;
before(async () => {
  await migrated();
  [tokens, { default: Account }] = await Promise.all([import("../../app/(admin)/settings/token-actions"), import("../../app/(admin)/settings/account/page")]);
  await db.insert(users).values({ id: "lin", email: "lin@example.com" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values({ orgId: "org", userId: "lin", role: "rep" });
});

const within = (node: unknown): ReactElement[] => (Array.isArray(node) ? node.flatMap(within) : isValidElement<{ children?: unknown }>(node) ? [node, ...within(node.props.children)] : []);
/** What a part of the settings offers to copy. */
const offered = (part: ReactElement) => [...renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, part)).matchAll(/<code[^>]*>(.*?)<\/code>/g)].map((m) => decodeEntities(m[1]));

/** Sends the messages of an MCP client over Streamable HTTP to the route at `address`, with `header` as it was copied. */
async function app(address: string, header?: string) {
  const { POST } = await import(`../../app${new URL(address).pathname}/route`);
  const headers = new Headers({ "content-type": "application/json", accept: "application/json, text/event-stream" });
  if (header) { const [, name, value] = header.match(/^([^:]+): (.+)$/)!; headers.set(name, value); }
  let id = 0;
  return async (method: string, params?: object) => {
    const told = method.startsWith("notifications/");
    const res: Response = await POST(new NextRequest(address, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...(told ? {} : { id: ++id }), method, params }) }));
    const said = await res.text();
    if (method === "initialize" && res.ok) headers.set("mcp-protocol-version", JSON.parse(said).result.protocolVersion);
    return { status: res.status, body: said ? JSON.parse(said) : null };
  };
}

test("the address and the header the settings show are all an app needs, until the token is revoked", async () => {
  const settings = (await actAs("lin", () => Account({ searchParams: Promise.resolve({}) }))).value;
  const shown = within(settings).find((e) => e.type === ApiTokens)!, { endpoint } = shown.props as { endpoint: string };
  const { value } = await actAs("lin", () => tokens.createApiToken("org", "an app"));
  assert.ok(value?.ok);
  const [address, ...more] = offered(shown);
  assert.deepEqual([address, more], [endpoint, []], "the address is there before there is a token");
  const [token, header, claudeCode] = offered(createElement(NewToken, { token: value.token, endpoint }));
  assert.equal(token, value.token);
  const asks = await app(address, header);

  const hello = await asks("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "an app", version: "1" } });
  assert.deepEqual([hello.status, hello.body.result.protocolVersion, hello.body.result.serverInfo.title], [200, "2025-06-18", "Allpage"]);
  assert.deepEqual(await asks("notifications/initialized"), { status: 202, body: null });
  const { body: { result: { tools } } } = await asks("tools/list");
  assert.ok(tools.some((t: { name: string }) => t.name === "list_pages"));
  const pages = await asks("tools/call", { name: "list_pages", arguments: {} });
  assert.deepEqual([pages.status, pages.body.result.isError, JSON.parse(pages.body.result.content[0].text)], [200, undefined, []]);
  assert.ok(claudeCode.startsWith("claude mcp add ") && claudeCode.includes(` ${address} `) && claudeCode.endsWith(`"${header}"`), "Claude Code gets the same two");

  const [{ id }] = await db.select({ id: apiTokens.id }).from(apiTokens);
  await actAs("lin", () => tokens.revokeApiToken(id));
  assert.equal((await asks("tools/list")).status, 401);
  assert.equal((await (await app(address))("tools/list")).status, 401, "no header");
});

test("the settings teach the address and signing in first, keep the token below, and list the apps with when they came and were last used", async () => {
  const app = { id: "c1", app: "Claude", space: "Kaiyue", createdAt: "2026-12-28", lastUsedAt: "2026-12-29" };
  const html = (apps: object[]) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(ApiTokens, { space: "org", apps, tokens: [], endpoint: "https://allpage.example/api/mcp" } as never)));
  const page = html([app, { ...app, id: "c2", app: "ChatGPT", lastUsedAt: null }]);
  const [signIn, token] = page.split("<details");
  assert.match(signIn, /https:\/\/allpage\.example\/api\/mcp/);
  assert.match(signIn, /In Claude, add a custom connector with this address, sign in/);
  assert.doesNotMatch(signIn, /token/i);
  for (const said of [/Claude <span[^>]*>· Kaiyue/, /Connected 2026-12-28 · Last used 2026-12-29/, /ChatGPT/, /Never used/]) assert.match(signIn, said);
  assert.equal(signIn.match(/>Disconnect</g)?.length, 2);
  assert.match(token, /access token/i);
  assert.match(token, /token-name/);
  assert.doesNotMatch(token.split(">")[0], /open/, "folded away");
  assert.doesNotMatch(html([]), /Disconnect/);
});

test("the account page lists what this person let in, in all their spaces", async () => {
  await db.insert(orgs).values({ id: "two", name: "Harbor", slug: "harbor" });
  await db.insert(users).values({ id: "wei", email: "wei@example.com" });
  await db.insert(members).values([{ id: "m2", orgId: "two", userId: "lin", role: "rep" }, { id: "m3", orgId: "org", userId: "wei", role: "rep" }]);
  for (const [id, memberId] of [["mine", "m2"], ["theirs", "m3"]]) {
    await db.insert(connections).values({ id, memberId, sessionVersion: 0, clientId: "x", app: "Claude", resource: appUrl("/api/mcp") });
    await db.insert(connectionSecrets).values({ hash: id, connectionId: id, kind: "refresh", expiresAt: new Date(Date.now() + 60_000) });
  }
  const page = (await actAs("lin", () => Account({ searchParams: Promise.resolve({}) }))).value;
  const { apps, endpoint } = within(page).find((e) => e.type === ApiTokens)!.props as { apps: { id: string; app: string; space: string }[]; endpoint: string };
  assert.deepEqual(apps.map(({ id, app, space }) => [id, app, space]), [["mine", "Claude", "Harbor"]]);
  assert.equal(endpoint, appUrl("/api/mcp"));

  const was = process.env.NEXT_PUBLIC_APP_URL;
  process.env.NEXT_PUBLIC_APP_URL = "https://allpage.example";
  try {
    const { value } = await actAs("lin", () => Account({ searchParams: Promise.resolve({}) }), { headers: { "x-forwarded-host": "old.example" } });
    assert.equal((within(value).find((e) => e.type === ApiTokens)!.props as { endpoint: string }).endpoint, "https://allpage.example/api/mcp", "the site's own address, wherever the page was opened");
  } finally { if (was === undefined) delete process.env.NEXT_PUBLIC_APP_URL; else process.env.NEXT_PUBLIC_APP_URL = was; }
});
