// An AI app that knows nothing of Allpage but what the settings give: an address and one header.
import { actAs } from "../test-session";
import { migrated } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { db } from "../db";
import { apiTokens, members, orgs, users } from "../db/schema";
import { appUrl } from "../urls";
import { connectWith } from "./connect";

let tokens: typeof import("../../app/(admin)/settings/token-actions");
before(async () => {
  await migrated();
  tokens = await import("../../app/(admin)/settings/token-actions");
  await db.insert(users).values({ id: "lin", email: "lin@example.com" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values({ orgId: "org", userId: "lin", role: "rep" });
});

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

test("the address and the header are all an app needs, until the token is revoked", async () => {
  const address = appUrl("/api/mcp"), { value } = await actAs("lin", () => tokens.createApiToken("org", "an app"));
  assert.ok(value?.ok);
  const { header, claudeCode } = connectWith(address, value.token);
  const asks = await app(address, header);

  const hello = await asks("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "an app", version: "1" } });
  assert.deepEqual([hello.status, hello.body.result.protocolVersion, hello.body.result.serverInfo.title], [200, "2025-06-18", "Allpage"]);
  assert.deepEqual(await asks("notifications/initialized"), { status: 202, body: null });
  const { body: { result: { tools } } } = await asks("tools/list");
  assert.ok(tools.some((t: { name: string }) => t.name === "list_pages"));
  const pages = await asks("tools/call", { name: "list_pages", arguments: {} });
  assert.deepEqual([pages.status, pages.body.result.isError, JSON.parse(pages.body.result.content[0].text)], [200, undefined, []]);
  assert.ok(claudeCode.includes(` ${address} `) && claudeCode.endsWith(`"${header}"`), "Claude Code gets the same two");

  const [{ id }] = await db.select({ id: apiTokens.id }).from(apiTokens);
  await actAs("lin", () => tokens.revokeApiToken(id));
  assert.equal((await asks("tools/list")).status, 401);
  assert.equal((await (await app(address))("tools/list")).status, 401, "no header");
});
