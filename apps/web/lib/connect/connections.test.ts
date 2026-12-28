// Connecting an AI app by signing in: from /connect to the first call, what is refused on the way, and what ends it. The site's
// own page, actions and routes run against a real database; only the apps' documents are made up.
import { actAs, form } from "../test-session";
import { migrated } from "../db/test-db";
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { unstable_getResponseFromNextConfig as configured } from "next/experimental/testing/server";
import nextConfig from "../../next.config";
import { hashToken } from "../api-tokens";
import { db } from "../db";
import { apiTokens, connections, connectionSecrets, decks, members, orgs, rateLimits, users } from "../db/schema";
import { hashUserPassword } from "../password";
import { latestUsed, liveConnections } from "./connections";
import { allows, asks, calls, CHATGPT, CLAUDE, CLAUDE_CODE, codeIn, connected, documents, internet, open, renew, RESOURCE, revoke, SITE, tokenRoute, tool, trade, without, type Fields } from "./test-app";

process.env.NEXT_PUBLIC_APP_URL = SITE;
const OLD = "old-password", MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
let net: Awaited<ReturnType<typeof internet>>, answer = documents, passwordHash: string;
let settings: typeof import("../../app/(admin)/settings/actions"), account: typeof import("../../app/(admin)/settings/account/actions"), tokens: typeof import("../../app/(admin)/settings/token-actions");
before(async () => {
  await migrated();
  net = await internet((req, res) => answer(req, res));
  passwordHash = await hashUserPassword(OLD);
  [settings, account, tokens] = await Promise.all([import("../../app/(admin)/settings/actions"), import("../../app/(admin)/settings/account/actions"), import("../../app/(admin)/settings/token-actions")]);
});
after(() => net.stop());
beforeEach(async () => {
  answer = documents;
  await db.execute(sql`truncate users, orgs, rate_limits cascade`);
  await db.insert(users).values(["lin", "boss", "new"].map((id) => ({ id, email: `${id}@example.com`, passwordHash })));
  await db.insert(orgs).values([{ id: "a", name: "Kaiyue", slug: "a" }, { id: "b", name: "Harbor", slug: "b" }, { id: "c", name: "Others", slug: "c" }]);
  await db.insert(members).values([{ id: "lin-a", orgId: "a", userId: "lin", role: "rep" }, { id: "lin-b", orgId: "b", userId: "lin", role: "rep" }, { id: "boss-a", orgId: "a", userId: "boss", role: "admin" }, { id: "boss-c", orgId: "c", userId: "boss", role: "admin" }]);
});
const LIN = { user: "lin", space: "lin.a" };
/** Lets time pass: everything that was written down is that much older. */
async function pass(ms: number) {
  const older = (column: string) => sql.raw(`"${column}" = "${column}" - interval '${ms} milliseconds'`);
  await db.execute(sql`update connection_secrets set ${older("expires_at")}, ${older("used_at")}`);
  await db.execute(sql`update connections set ${older("created_at")}, ${older("last_used_at")}`);
  await db.execute(sql`update rate_limits set ${older("window_start")}`);
}
const at = (to?: URL) => (to ? to.origin + to.pathname : undefined);
const answered = (to?: URL) => Object.fromEntries(to!.searchParams);
const INVALID = { status: 400, body: { error: "invalid_grant" } };
const said = ({ status, body }: { status: number; body: object }) => ({ status, body });

test("an app finds out where to sign in, is let in, and works, from the address alone", async () => {
  const first = await calls(null);
  assert.equal(first.status, 401);
  assert.equal(first.headers.get("www-authenticate"), `Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp"`);
  assert.match((await calls("at_nobody")).headers.get("www-authenticate")!, /^Bearer error="invalid_token", resource_metadata=/);
  const reads = async (path: string) => {
    const res = await configured({ url: `${SITE}${path}`, nextConfig });
    const { GET } = await import(`../../app${new URL(res.headers.get("x-middleware-rewrite")!).pathname}/route`);
    return (await GET() as Response).json();
  };
  const about = await reads("/.well-known/oauth-protected-resource/api/mcp");
  assert.deepEqual([about.resource, about.authorization_servers], [RESOURCE, [SITE]]);
  const server = await reads("/.well-known/oauth-authorization-server");
  assert.deepEqual([server.issuer, server.authorization_endpoint, server.token_endpoint, server.revocation_endpoint], [SITE, `${SITE}/connect`, `${SITE}/api/connect/token`, `${SITE}/api/connect/revoke`]);
  assert.deepEqual([server.code_challenge_methods_supported, server.token_endpoint_auth_methods_supported, server.client_id_metadata_document_supported, server.authorization_response_iss_parameter_supported], [["S256"], ["none"], true, true]);

  const { page, to } = await open(LIN, asks(CLAUDE));
  assert.equal(to, undefined);
  assert.match(page, /把 Claude 连接到 Allpage/);
  const back = await allows(LIN, asks(CLAUDE));
  assert.equal(at(back), CLAUDE.back);
  assert.deepEqual({ ...answered(back), code: "" }, { code: "", state: "st-1234567890", iss: SITE });
  const got = await trade(codeIn(back));
  assert.deepEqual([got.status, got.body.token_type, got.body.expires_in, got.headers.get("cache-control")], [200, "Bearer", 3600, "no-store"]);
  const { access_token: access, refresh_token: refresh } = got.body;
  const made = await tool(access, "create_page", { kind: "page", title: "Offer", html: "<!DOCTYPE html><html><head><title>Offer</title></head><body><h1>Offer 42</h1></body></html>" });
  const { id } = JSON.parse(made.text);
  assert.match((await tool(access, "read_page", { id })).text, /Offer 42/);
  const [deck] = await db.select().from(decks);
  assert.deepEqual([deck.ownerId, deck.orgId], ["lin", "a"]);
  assert.equal((await calls((await renew(refresh)).body.access_token)).status, 200);
});

test("every app in the list connects, and each is answered at its own address", async () => {
  for (const app of [CLAUDE, CLAUDE_CODE, CHATGPT]) {
    const back = await allows(LIN, asks(app));
    assert.equal(at(back), app.back);
    assert.equal((await trade(codeIn(back), app)).status, 200, app.id);
  }
});

test("an app or an address that is not right keeps the person here: nothing is sent anywhere", async () => {
  for (const [what, more, says] of [
    ["an unknown app", { client_id: "https://evil.example/oauth/app" }, /这个应用还不能用登录的方式连接/],
    ["another address", { redirect_uri: "https://evil.example/cb" }, /这个应用还不能用登录的方式连接/],
    ["both wrong and more", { redirect_uri: "https://evil.example/cb", response_type: "token", resource: "x" }, /这个应用还不能用登录的方式连接/],
  ] as [string, Fields, RegExp][]) {
    const { page, to } = await open(LIN, asks(CLAUDE, more));
    assert.equal(to, undefined, what);
    assert.match(page, says, what);
    assert.doesNotMatch(page, /evil\.example/, what);
    const pressed = await allows(LIN, asks(CLAUDE, more));
    assert.equal(at(pressed), "http://localhost:3000/connect", what);
  }
  assert.match((await open(LIN, { ...asks(CLAUDE), redirect_uri: [CLAUDE.back, "https://evil.example/cb"] })).page, /这个连接请求不对/);
  assert.deepEqual(await db.select().from(connections), []);
});

test("a request that lacks something goes back to the app with the reason, and makes no connection", async () => {
  const cases: [string, Fields, string][] = [
    ["no PKCE", without(asks(CLAUDE), "code_challenge"), "invalid_request"],
    ["no method", without(asks(CLAUDE), "code_challenge_method"), "invalid_request"],
    ["plain", asks(CLAUDE, { code_challenge_method: "plain" }), "invalid_request"],
    ["a short challenge", asks(CLAUDE, { code_challenge: "x" }), "invalid_request"],
    ["tokens in the address", asks(CLAUDE, { response_type: "token" }), "unsupported_response_type"],
    ["no resource", without(asks(CLAUDE), "resource"), "invalid_target"],
    ["another site's resource", asks(CLAUDE, { resource: "https://evil.example/api/mcp" }), "invalid_target"],
    ["another address of ours", asks(CLAUDE, { resource: SITE }), "invalid_target"],
  ];
  for (const [what, fields, error] of cases) {
    const { to } = await open(LIN, fields);
    assert.equal(at(to), CLAUDE.back, what);
    assert.deepEqual(answered(to), { error, state: "st-1234567890", iss: SITE }, what);
    assert.equal(at(await allows(LIN, fields)), "http://localhost:3000/connect", what);
  }
  assert.deepEqual(await db.select().from(connections), []);
});

test("Cancel tells the app no, with what it sent along", async () => {
  const { page } = await open(LIN, asks(CLAUDE, { state: "a b&c=中文" }));
  const cancel = new URL(page.match(/href="(https:\/\/claude\.ai[^"]+)"/)![1].replaceAll("&amp;", "&"));
  assert.deepEqual(answered(cancel), { error: "access_denied", state: "a b&c=中文", iss: SITE });
});

test("when an app's document cannot be read the page says to try later, not that the app is wrong", async () => {
  answer = (_req, res) => { res.writeHead(503).end(); };
  const { page } = await open(LIN, asks(CLAUDE));
  assert.match(page, /现在连不上/);
  assert.match(page, /请稍后再试/);
  assert.doesNotMatch(page, /还不能用登录/);
  assert.match(page, /href="\/connect\?[^"]*client_id=/, "with the same request to try again");
  assert.equal(at(await allows(LIN, asks(CLAUDE))), "http://localhost:3000/connect");
  assert.deepEqual(await db.select().from(connections), []);
});

test("Allow counts for the person who is signed in, and for a space of theirs", async () => {
  for (const [who, space] of [[LIN, "c"], [LIN, "nowhere"], [{ user: "new" }, "a"], [{ user: "", session: "" }, "a"]] as const) assert.notEqual(at(await allows(who, asks(CLAUDE), space)), CLAUDE.back, JSON.stringify([who, space]));
  assert.deepEqual(await db.select().from(connections), []);
  const { access } = await connected(LIN, CLAUDE, "b");
  await tool(access, "create_page", { kind: "page", title: "x", html: "<!DOCTYPE html><html><head></head><body>x</body></html>" });
  assert.equal((await db.select().from(decks))[0].orgId, "b", "the space that was chosen, not the one that is open");
});

test("the page names the account, the space, the app and where it goes back to, in both languages", async () => {
  const zh = (await open(LIN, asks(CLAUDE))).page, en = (await open({ ...LIN, lang: "en" }, asks(CLAUDE))).page;
  for (const page of [zh, en]) for (const word of ["lin@example.com", "Kaiyue", "Harbor", "claude.ai"]) assert.ok(page.includes(word), word);
  assert.match(zh, /<option[^>]*value="a"[^>]*selected|<option[^>]*selected[^>]*value="a"/);
  assert.match(en, /Connect Claude to Allpage/);
  assert.doesNotMatch(en.replaceAll("中文", ""), /\p{Script=Han}/u);
  assert.doesNotMatch(zh, /只有你刚才/);
  const local = (await open(LIN, asks(CLAUDE_CODE))).page;
  assert.match(local, /把 Claude Code 连接到 Allpage/);
  assert.match(local, /只有你刚才在这台电脑上用 Claude Code 连接 Allpage，才点同意（localhost:51234）/);
});

test("no other site can show the page in a frame, and its address is passed on to nobody", async () => {
  const { headers } = await configured({ url: `${SITE}/connect?state=x`, nextConfig });
  assert.equal(headers.get("content-security-policy"), "frame-ancestors 'none'", "and no form-action, which would stop the way back to the app");
  assert.deepEqual([headers.get("x-frame-options"), headers.get("referrer-policy"), headers.get("cache-control")], ["DENY", "strict-origin", "private, no-store"]);
});

test("a code is good once, for its own app, address and secret, and for a minute", async () => {
  const fresh = async () => codeIn(await allows(LIN, asks(CLAUDE)));
  const wrong: [string, { id: string; back: string }, Fields][] = [
    ["another app", CHATGPT, { redirect_uri: CLAUDE.back }], ["another address", { ...CLAUDE, back: `${CLAUDE.back}/x` }, {}], ["another verifier", CLAUDE, { code_verifier: "w".repeat(43) }],
    ["no verifier", CLAUDE, { code_verifier: "" }], ["the challenge as verifier", CLAUDE, { code_verifier: asks(CLAUDE).code_challenge }],
  ];
  for (const [what, app, more] of wrong) assert.deepEqual(said(await trade(await fresh(), app, more)), INVALID, what);
  assert.deepEqual(said(await trade(await fresh(), CLAUDE, { resource: "https://evil.example/api/mcp" })), { status: 400, body: { error: "invalid_target" } });
  const late = await fresh();
  await pass(MINUTE + 1000);
  assert.deepEqual(said(await trade(late)), INVALID, "a minute later");

  const code = await fresh(), { body } = await trade(code);
  assert.equal((await calls(body.access_token)).status, 200);
  assert.deepEqual(said(await trade(code)), INVALID, "a second time");
  assert.equal((await calls(body.access_token)).status, 401, "and then nobody can say who had it first");
  assert.deepEqual(said(await renew(body.refresh_token)), INVALID);
});

test("of two that come with one code at once, at most one gets tokens", async () => {
  const code = codeIn(await allows(LIN, asks(CLAUDE)));
  const both = await Promise.all([trade(code), trade(code)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
});

test("each kind of secret opens only its own door", async () => {
  const code = codeIn(await allows(LIN, asks(CLAUDE)));
  assert.equal((await calls(code)).status, 401);
  assert.deepEqual(said(await renew(code)), INVALID);
  const { access, refresh } = await connected(LIN);
  assert.equal((await calls(refresh)).status, 401);
  assert.deepEqual(said(await renew(access)), INVALID);
  assert.deepEqual(said(await trade(refresh)), INVALID);
  const { POST: upload } = await import("../../app/api/mcp/files/route");
  const body = new FormData(); body.append("file", new File(["hello"], "note.txt", { type: "text/plain" }));
  assert.equal((await upload(new NextRequest(`${SITE}/api/mcp/files`, { method: "POST", body, headers: { authorization: `Bearer ${access}` } }))).status, 401, "it is for one address");
});

test("a token is for the address it was made for", async () => {
  const { access, refresh } = await connected(LIN);
  await db.update(connections).set({ resource: "https://old.example/api/mcp" });
  assert.equal((await calls(access)).status, 401);
  assert.deepEqual(said(await renew(refresh)), INVALID);
  assert.deepEqual(await liveConnections("lin"), []);
});

test("an access token lasts an hour; the refresh token gives the next pair, and only to its own app", async () => {
  const { access, refresh } = await connected(LIN);
  assert.deepEqual(said(await renew(refresh, CHATGPT)), INVALID);
  assert.deepEqual(said(await renew(refresh, CLAUDE, { resource: "https://evil.example/api/mcp" })), { status: 400, body: { error: "invalid_target" } });
  await pass(59 * MINUTE);
  assert.equal((await calls(access)).status, 200);
  await pass(2 * MINUTE);
  assert.equal((await calls(access)).status, 401);
  const next = await renew(refresh, CLAUDE, { resource: RESOURCE });
  assert.equal(next.status, 200);
  assert.notEqual(next.body.refresh_token, refresh);
  assert.equal((await calls(next.body.access_token)).status, 200);
});

test("a used refresh token is taken again within a minute, since the answer may be lost; later it ends the connection", async () => {
  const { refresh } = await connected(LIN);
  const first = await renew(refresh);
  await pass(50_000);
  const again = await renew(refresh);
  assert.equal(again.status, 200);
  await pass(20_000);
  assert.equal((await calls(again.body.access_token)).status, 200);
  assert.deepEqual(said(await renew(refresh)), INVALID);
  for (const pair of [first, again]) {
    assert.equal((await calls(pair.body.access_token)).status, 401);
    assert.deepEqual(said(await renew(pair.body.refresh_token)), INVALID);
  }
  assert.deepEqual(await db.select().from(connections), []);
});

test("a refresh token that nobody used for sixty days has run out", async () => {
  const { refresh } = await connected(LIN);
  await pass(59 * DAY);
  const next = await renew(refresh);
  assert.equal(next.status, 200);
  await pass(61 * DAY);
  assert.deepEqual(await liveConnections("lin"), []);
  assert.deepEqual(said(await renew(next.body.refresh_token)), INVALID);
});

/** Every way a connection ends, as the site's own actions do it. `again` undoes what can be undone. */
const ENDS: Record<string, { end: () => Promise<unknown>; again?: () => Promise<unknown> }> = {
  "the password is changed": { end: () => actAs("lin", () => account.setPassword(form({ current: OLD, password: "new-password", confirm: "new-password" }))) },
  "the person is taken out of the company": {
    end: () => actAs("boss", () => settings.removeMember("a", form({ memberId: "lin-a" })), { cookies: { webdeck_space: "boss.a" } }),
    again: () => db.insert(members).values({ id: "lin-a", orgId: "a", userId: "lin", role: "rep" }),
  },
  "the account is deleted": { end: () => db.delete(users).where(eq(users.id, "lin")), again: async () => { await db.insert(users).values({ id: "lin", email: "lin@example.com" }); await db.insert(members).values({ id: "lin-a", orgId: "a", userId: "lin", role: "rep" }); } },
  "the person disconnects it in the settings": { end: async () => { const [{ id }] = await liveConnections("lin"); await actAs("lin", () => tokens.disconnectApp(id)); } },
};
for (const [what, { end, again }] of Object.entries(ENDS)) test(`when ${what}, the token in use, the unused refresh token and a code on its way stop at once`, async () => {
  const { access, refresh } = await connected(LIN), code = codeIn(await allows(LIN, asks(CHATGPT)));
  assert.equal((await calls(access)).status, 200);
  const waiting = what.includes("disconnects");
  await end();
  for (const when of ["at once", ...(again ? ["also when they are back"] : [])]) {
    if (when !== "at once") await again!();
    assert.equal((await calls(access)).status, 401, when);
    assert.deepEqual(said(await renew(refresh)), INVALID, when);
    if (!waiting) assert.deepEqual(said(await trade(code, CHATGPT)), INVALID, when);
    assert.deepEqual(await liveConnections("lin"), [], when);
  }
});

test("disconnecting one leaves the others, and nobody can end somebody else's", async () => {
  const claude = await connected(LIN), chatgpt = await connected(LIN, CHATGPT, "b"), boss = await connected({ user: "boss" });
  const list = await liveConnections("lin");
  assert.deepEqual(list.map((c) => [c.app, c.space]).sort(), [["ChatGPT", "Harbor"], ["Claude", "Kaiyue"]]);
  await actAs("boss", () => tokens.disconnectApp(list[0].id));
  assert.equal((await liveConnections("lin")).length, 2);
  await actAs("lin", () => tokens.disconnectApp(list.find((c) => c.app === "Claude")!.id));
  assert.deepEqual([(await calls(claude.access)).status, (await calls(chatgpt.access)).status, (await calls(boss.access)).status], [401, 200, 200]);
});

test("taken out of one company, a person keeps what they connected to another", async () => {
  const a = await connected(LIN), b = await connected(LIN, CLAUDE, "b");
  await ENDS["the person is taken out of the company"].end();
  assert.deepEqual([(await calls(a.access)).status, (await calls(b.access)).status], [401, 200]);
});

test("an app can sign itself out, with either token", async () => {
  for (const which of ["access", "refresh"] as const) {
    const pair = await connected(LIN);
    assert.equal(await revoke(pair[which]), 200);
    assert.equal((await calls(pair.access)).status, 401);
    assert.deepEqual(said(await renew(pair.refresh)), INVALID);
  }
  assert.equal(await revoke("rt_nobody"), 200, "the same answer for one that nobody has");
});

test("at another address that leads here too, an app is told the right one in words, and nobody signs in there", async () => {
  await db.insert(apiTokens).values({ orgId: "a", userId: "lin", name: "laptop", prefix: "wd_x", hash: hashToken(`wd_${"x".repeat(43)}`) });
  const { access } = await connected(LIN);
  for (const other of [{ host: "old.example" }, { host: "10.0.0.1:3000", "x-forwarded-host": "old.example" }, { host: "allpage.example.old.example" }] as Fields[]) {
    for (const token of [null, "at_nobody", access]) {
      const { status, headers, body } = await calls(token, "initialize", {}, other);
      assert.deepEqual([status, headers.get("www-authenticate")], [410, null], "no way to sign in from there: the tokens would be for the other address");
      assert.equal(body.error.message, `Signing in does not work at this address. Open ${SITE}, go to Settings, My account, and copy the address shown under "Connect AI apps".`);
    }
    assert.equal((await calls(`wd_${"x".repeat(43)}`, "tools/list", undefined, other)).status, 200, "an access token set up there earlier goes on working");
  }
  for (const own of [{ host: "allpage.example" }, { host: "10.0.0.1:3000", "x-forwarded-host": "allpage.example" }] as Fields[]) assert.deepEqual([(await calls(null, "initialize", {}, own)).status, (await calls(access, "initialize", {}, own)).status], [401, 200]);
  for (const resource of ["https://old.example/api/mcp", "http://allpage.example/api/mcp"]) assert.equal(answered((await open(LIN, asks(CLAUDE, { resource }))).to).error, "invalid_target");
});

test("a member's access token works as before, also after the password is changed", async () => {
  await db.insert(apiTokens).values({ orgId: "a", userId: "lin", name: "laptop", prefix: "wd_x", hash: hashToken(`wd_${"x".repeat(43)}`) });
  assert.equal((await calls(`wd_${"x".repeat(43)}`)).status, 200);
  await ENDS["the password is changed"].end();
  assert.equal((await calls(`wd_${"x".repeat(43)}`)).status, 200);
});

test("the database holds no secret, only what one can be recognised by", async () => {
  const code = codeIn(await allows(LIN, asks(CLAUDE))), { body } = await trade(code), next = await renew(body.refresh_token);
  const kept = JSON.stringify([await db.select().from(connections), await db.select().from(connectionSecrets), await db.select().from(rateLimits)]);
  assert.ok(kept.includes(CLAUDE.id));
  for (const secret of [code, body.access_token, body.refresh_token, next.body.access_token, next.body.refresh_token]) assert.ok(!kept.includes(secret) && !kept.includes(secret.slice(3)));
});

test("a use is written down at most every five minutes", async () => {
  const { access } = await connected(LIN);
  const used = async () => (await liveConnections("lin"))[0].lastUsedAt?.getTime() ?? null;
  assert.equal(await used(), null);
  await calls(access);
  const first = await used();
  assert.ok(first);
  await pass(4 * MINUTE);
  await calls(access);
  assert.equal(await used(), first - 4 * MINUTE);
  await pass(2 * MINUTE);
  await calls(access);
  assert.ok((await used())! >= first);
});

test("of several connections the one used last is known, also when both are in use within the same minutes", async () => {
  const latest = async () => latestUsed(await liveConnections("lin"));
  const desk = await connected({ user: "lin" }, CLAUDE_CODE), [{ id: deskId }] = await liveConnections("lin");
  await calls(desk.access);
  assert.equal(await latest(), null, "one alone needs no mark");
  const laptop = await connected({ user: "lin" }, CLAUDE_CODE, "b"), laptopId = (await liveConnections("lin")).find(({ id }) => id !== deskId)!.id;
  assert.equal(await latest(), deskId);
  for (let i = 0; i < 2; i++) {
    await pass(10);
    await calls(laptop.access);
    assert.equal(await latest(), laptopId);
    await pass(10);
    await calls(desk.access);
    assert.equal(await latest(), deskId);
  }
  await pass(MINUTE);
  await calls((await connected({ user: "boss" })).access);
  const before = await liveConnections("lin");
  await calls(desk.access);
  assert.deepEqual(await liveConnections("lin"), before, "still once in five minutes, when only somebody else was in between");
});

test("no connection is marked as used last when none was used, or when two were at the same moment", () => {
  const at = new Date(), none = { id: "a", lastUsedAt: null };
  assert.equal(latestUsed([none, { id: "b", lastUsedAt: null }]), null);
  assert.equal(latestUsed([{ id: "a", lastUsedAt: at }, { id: "b", lastUsedAt: new Date(at) }]), null);
  assert.equal(latestUsed([none, { id: "b", lastUsedAt: at }]), "b");
  assert.equal(latestUsed([]), null);
});

test("what has run out is swept away when somebody connects or an app renews", async () => {
  const old = await connected(LIN);
  await allows(LIN, asks(CHATGPT)); // never traded
  const kept = async () => [(await db.select().from(connections)).map((c) => c.app).sort(), (await db.select().from(connectionSecrets)).map((s) => s.kind).sort()];
  await pass(2 * 60 * MINUTE);
  await renew(old.refresh);
  assert.deepEqual(await kept(), [["Claude"], ["access", "code", "refresh", "refresh"]], "the used code is remembered for a week");
  await pass(8 * DAY);
  await allows({ user: "boss" }, asks(CHATGPT));
  assert.deepEqual(await kept(), [["ChatGPT", "Claude"], ["code", "refresh"]]);
  await pass(70 * DAY);
  await allows({ user: "boss" }, asks(CHATGPT));
  assert.deepEqual(await kept(), [["ChatGPT"], ["code"]]);
});

const inTurn = async <T,>(times: number, run: () => Promise<T>) => { const out: T[] = []; for (let i = 0; i < times; i++) out.push(await run()); return out; };

test("opening, allowing and renewing each have a limit, by person or connection, and it passes", async () => {
  await inTurn(60, () => open(LIN, asks(CLAUDE)));
  assert.match((await open(LIN, asks(CLAUDE))).page, /连接次数太多/);
  assert.match((await open({ user: "boss" }, asks(CLAUDE))).page, /把 Claude 连接到 Allpage/);
  await inTurn(20, () => allows(LIN, asks(CLAUDE)));
  const stopped = await allows(LIN, asks(CLAUDE));
  assert.deepEqual([at(stopped), stopped.searchParams.get("wait"), stopped.searchParams.get("state")], ["http://localhost:3000/connect", "15", "st-1234567890"]);
  const boss = await connected({ user: "boss" });
  let { refresh } = boss;
  await inTurn(29, async () => { refresh = (await renew(refresh)).body.refresh_token; });
  const full = await renew(refresh);
  assert.deepEqual([full.status, full.headers.get("retry-after")], [429, "900"]);
  await pass(16 * MINUTE);
  assert.equal((await renew(refresh)).status, 200, "it was not used up");
  assert.match((await open(LIN, asks(CLAUDE))).page, /把 Claude 连接到 Allpage/);
});

test("guesses from one network come to an end, and take nobody's connection with them", async () => {
  const { refresh } = await connected(LIN);
  const tried = await inTurn(101, () => renew("rt_guess"));
  assert.deepEqual([tried[99].status, tried[100].status], [400, 429]);
  assert.equal((await renew(refresh)).status, 200, "Claude's customers share one network");
  assert.equal((await renew("rt_guess", CLAUDE, {}, { "x-forwarded-for": "198.51.100.4" })).status, 400);
});

test("sixty calls a minute are a person's, not a connection's", async () => {
  await db.insert(users).values({ id: "busy", email: "busy@example.com" });
  await db.insert(members).values({ orgId: "a", userId: "busy", role: "rep" });
  const one = await connected({ user: "busy" }), two = await connected({ user: "busy" }, CHATGPT);
  const all = await inTurn(61, async () => (await calls(one.access, "ping")).status);
  assert.deepEqual([all[59], all[60]], [200, 429]);
  assert.equal((await calls(two.access, "ping")).status, 429);
  assert.equal((await calls((await connected({ user: "boss" })).access, "ping")).status, 200);
});

test("the token address takes a form with each field once, and nothing else", async () => {
  const code = codeIn(await allows(LIN, asks(CLAUDE)));
  assert.deepEqual(said(await tokenRoute(JSON.stringify({ grant_type: "authorization_code", code }), { "content-type": "application/json" })), { status: 400, body: { error: "invalid_request" } });
  assert.deepEqual(said(await tokenRoute(`grant_type=authorization_code&code=${code}&code=x&client_id=${CLAUDE.id}`)), { status: 400, body: { error: "invalid_request" } });
  assert.deepEqual(said(await tokenRoute("grant_type=password&username=lin&password=x")), { status: 400, body: { error: "unsupported_grant_type" } });
  assert.deepEqual(said(await tokenRoute("grant_type=refresh_token")), { status: 400, body: { error: "invalid_request" } });
});
