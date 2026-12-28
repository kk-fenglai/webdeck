// Temporary: many requests at once against a real Postgres server, through the running site.
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { connect, disconnect, liveConnections } from "../../apps/web/lib/connect/connections";
import { db } from "../../apps/web/lib/db/index";
import { connections, members, orgs, users } from "../../apps/web/lib/db/schema";
import { membershipIn } from "../../apps/web/lib/spaces";

const SITE = "http://localhost:3000", id = "https://claude.ai/oauth/mcp-oauth-client-metadata", back = "https://claude.ai/api/mcp/auth_callback", verifier = "v".repeat(43);
const client = { id, app: "Claude", redirectUri: back, local: false }, challenge = createHash("sha256").update(verifier).digest("base64url");
await db.insert(users).values({ id: "race", email: "race@example.com" });
await db.insert(orgs).values({ id: "race", slug: "race", name: "Race" });
await db.insert(members).values({ orgId: "race", userId: "race", role: "rep" });
const m = (await membershipIn({ id: "race", email: "race@example.com", name: null }, "race"))!;
const post = async (fields: Record<string, string>) => { const r = await fetch(`${SITE}/api/connect/token`, { method: "POST", body: new URLSearchParams({ client_id: id, ...fields }) }); return { status: r.status, body: await r.json() }; };
const code = () => connect(m, 0, client, { code_challenge: challenge });
const trade = (c: string) => post({ grant_type: "authorization_code", code: c, redirect_uri: back, code_verifier: verifier });
const renew = (r: string) => post({ grant_type: "refresh_token", refresh_token: r });
let bad = 0;
const check = (what: string, ok: boolean, more: unknown) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} race: ${what}`, ok ? "" : JSON.stringify(more)); };

for (let i = 0; i < 5; i++) {
  const c = await code(), all = (await Promise.all(Array.from({ length: 8 }, () => trade(c)))).map((r) => r.status);
  check("one code, eight at once: one gets tokens, nobody an error of ours", all.filter((s) => s === 200).length === 1 && all.every((s) => s === 200 || s === 400), all);
}
for (let i = 0; i < 20; i++) {
  await db.delete(connections);
  const { body } = await trade(await code()), [{ id: which }] = await liveConnections("race");
  const [a, , b] = await Promise.all([renew(body.refresh_token), disconnect("race", which), renew(body.refresh_token)]);
  const left = (await db.select().from(connections).where(eq(connections.id, which))).length;
  const late = a.body.access_token ?? b.body.access_token;
  const call = late ? (await fetch(`${SITE}/api/mcp`, { method: "POST", headers: { authorization: `Bearer ${late}` }, body: "{}" })).status : 401;
  if (a.status >= 500 || b.status >= 500 || left || call !== 401) check("disconnecting while the app renews", false, [a.status, b.status, left, call]);
}
check("disconnected twenty times while the app renewed: gone each time, and no error", !bad, bad);
process.exit(bad ? 1 : 0);
