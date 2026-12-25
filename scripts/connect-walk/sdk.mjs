// The official MCP client against a production build, with nothing but the address and the header.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createHash } from "node:crypto";

const from = createRequire(`${process.env.SDK}/package.json`);
const { Client } = await import(pathToFileURL(from.resolve("@modelcontextprotocol/sdk/client/index.js")));
const { StreamableHTTPClientTransport } = await import(pathToFileURL(from.resolve("@modelcontextprotocol/sdk/client/streamableHttp.js")));
const token = "wd_only-for-this-test", ADDRESS = "http://localhost:3000/api/mcp";
const db = new pg.Client(process.env.DATABASE_URL); await db.connect();
await db.query(`insert into users (id, email) values ('lin', 'lin@example.com')`);
await db.query(`insert into orgs (id, name, slug) values ('org', 'Kaiyue', 'kaiyue')`);
await db.query(`insert into members (id, org_id, user_id, role) values ('m', 'org', 'lin', 'rep')`);
await db.query(`insert into api_tokens (id, user_id, org_id, name, hash, prefix) values ('t', 'lin', 'org', 'an app', $1, 'wd_only-fo')`, [createHash("sha256").update(token).digest("hex")]);
let ran = 0, passed = 0;
const check = (name, ok, more) => { ran++; if (ok) passed++; console.log(ok ? "ok" : "FAIL", name, JSON.stringify(more)); };
const client = (Authorization) => {
  const c = new Client({ name: "an app", version: "1" });
  return { c, go: () => c.connect(new StreamableHTTPClientTransport(new URL(ADDRESS), { requestInit: { headers: Authorization ? { Authorization } : {} } })) };
};
const fails = (run) => run().then(() => "worked", (e) => String(e.code ?? e.message));
const { c, go } = client(`Bearer ${token}`);
await go();
check("connects", c.getServerVersion()?.title === "Allpage", c.getServerVersion());
check("lists the tools", (await c.listTools()).tools.length === 7, (await c.listTools()).tools.map((t) => t.name));
const pages = await c.callTool({ name: "list_pages", arguments: {} });
check("reads", !pages.isError && pages.content[0].text === "[]", pages);
await db.query(`update api_tokens set revoked_at = now()`);
const after = await fails(() => c.listTools()); check("is refused once the token is revoked", /401|unauthorized/i.test(after), after);
const none = await fails(client().go); check("is refused without the header", /401|unauthorized/i.test(none), none);
await c.close().catch(() => {}); await db.end();
console.log(`official client: expected 5, ran ${ran}, passed ${passed}`);
process.exit(ran === 5 && passed === 5 ? 0 : 1);
