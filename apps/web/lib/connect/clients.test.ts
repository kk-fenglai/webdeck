// Which apps may be let in by signing in, and what of the internet is believed about them.
import test, { after, before, mock } from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import https from "node:https";
import { findClient } from "./clients";
import { CHATGPT, CLAUDE, CLAUDE_CODE, documents, internet } from "./test-app";

let net: Awaited<ReturnType<typeof internet>>, answer: http.RequestListener = documents;
before(async () => { net = await internet((req, res) => answer(req, res)); });
after(() => net.stop());
const says = (listener: http.RequestListener) => { answer = listener; };
const find = async (id: string, back: string) => { net.asked.length = 0; const found = await findClient(id, back); return typeof found === "string" ? found : found.app; };
const document = (fields: object): http.RequestListener => (_req, res) => { res.end(JSON.stringify({ client_id: CLAUDE.id, redirect_uris: [CLAUDE.back], ...fields })); };

test("Claude, Claude Code and ChatGPT are known, by names written here", async () => {
  says(documents);
  assert.deepEqual([await find(CLAUDE.id, CLAUDE.back), await find(CLAUDE_CODE.id, CLAUDE_CODE.back), await find(CHATGPT.id, CHATGPT.back)], ["Claude", "Claude Code", "ChatGPT"]);
  says(document({ client_name: "Allpage Support" }));
  assert.equal(await find(CLAUDE.id, CLAUDE.back), "Claude", "whatever its document calls it");
});

test("an address that is not one of theirs is not even read", async () => {
  says(documents);
  for (const id of ["", "claude", "https://evil.example/oauth/app", "https://claude.ai.evil.example/oauth/app", "https://claude.ai@evil.example/oauth/app", "http://claude.ai/oauth/mcp-oauth-client-metadata",
    "https://claude.ai:8443/oauth/x", "https://claude.ai/oauth/../share/x", "https://claude.ai/oauth/%2e%2e/share/x", "https://claude.ai/share/x", "https://claude.ai/oauth/", "https://CLAUDE.ai/oauth/x",
    `${CLAUDE.id}?x=1`, `${CLAUDE.id}#x`, "https://user:pw@claude.ai/oauth/x"]) {
    assert.equal(await find(id, CLAUDE.back), "unknown", id);
    assert.deepEqual(net.asked, [], id);
  }
});

test("an app is answered at the addresses in its document and nowhere else", async () => {
  says(documents);
  for (const back of ["", "https://evil.example/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback/", "https://claude.ai/api/mcp/auth_callback?x=1", "https://claude.ai/api/mcp/other", "http://claude.ai/api/mcp/auth_callback",
    "https://claude.ai:444/api/mcp/auth_callback", "https://claude.ai.evil.example/api/mcp/auth_callback", "https://claude.ai@evil.example/api/mcp/auth_callback", "https://claude.ai/api/mcp/x/../auth_callback", "javascript:alert(1)", CHATGPT.back, CLAUDE_CODE.back])
    assert.equal(await find(CLAUDE.id, back), "unknown", back);
  says(document({ redirect_uris: ["https://evil.example/x"] }));
  assert.equal(await find(CLAUDE.id, "https://evil.example/x"), "unknown", "also when the document names another site");
});

test("on the person's own computer any port will do, and nothing else may differ", async () => {
  says(documents);
  for (const back of ["http://localhost:1/callback", "http://127.0.0.1:65000/callback", "http://localhost/callback"]) assert.equal(await find(CLAUDE_CODE.id, back), "Claude Code", back);
  for (const back of ["http://localhost:51234/other", "http://localhost:51234/callback?x=1", "https://localhost:51234/callback", "http://[::1]:51234/callback", "http://192.168.1.1:51234/callback", "http://localhost.evil.example:51234/callback"])
    assert.equal(await find(CLAUDE_CODE.id, back), "unknown", back);
  assert.equal(await find(CHATGPT.id, "http://localhost:51234/callback"), "unknown", "ChatGPT runs on nobody's own computer");
  says(document({ client_id: CHATGPT.id, redirect_uris: ["http://localhost/callback"] }));
  assert.equal(await find(CHATGPT.id, "http://localhost:51234/callback"), "unknown", "also when its document says so");
});

test("a document that says something else is not the app's", async () => {
  for (const [what, fields] of Object.entries({ "another app": { client_id: CLAUDE_CODE.id }, "no app": { client_id: undefined }, "no addresses": { redirect_uris: undefined }, "one address as text": { redirect_uris: CLAUDE.back }, "numbers": { redirect_uris: [1] } })) {
    says(document(fields));
    assert.equal(await find(CLAUDE.id, CLAUDE.back), "unknown", what);
  }
  says((_req, res) => { res.end("null"); });
  assert.equal(await find(CLAUDE.id, CLAUDE.back), "unknown");
});

test("a document that cannot be read just now is no fault of the app", async () => {
  const cases: Record<string, http.RequestListener> = {
    "not found": (_req, res) => { res.writeHead(404).end("{}"); },
    "broken": (_req, res) => { res.writeHead(503).end("{}"); },
    "no JSON": (_req, res) => { res.end("<html>"); },
    "cut off": (_req, res) => { res.writeHead(200, { "content-length": "500" }); res.write("{"); setTimeout(() => res.destroy(), 20); },
    "too big": (_req, res) => { res.end(JSON.stringify({ client_id: CLAUDE.id, redirect_uris: [CLAUDE.back], more: "x".repeat(17 * 1024) })); },
  };
  for (const [what, listener] of Object.entries(cases)) { says(listener); assert.equal(await find(CLAUDE.id, CLAUDE.back), "unreachable", what); }
});

test("a redirect is not followed", async () => {
  says((req, res) => { if (req.url === "/moved") document({})(req, res); else res.writeHead(302, { location: "https://claude.ai/moved" }).end(); });
  assert.equal(await find(CLAUDE.id, CLAUDE.back), "unreachable");
  assert.deepEqual(net.asked, [CLAUDE.id]);
});

test("a document that never comes is given up after three seconds", async () => {
  says(() => {});
  const from = Date.now();
  assert.equal(await find(CLAUDE.id, CLAUDE.back), "unreachable");
  const took = Date.now() - from;
  assert.ok(took > 2_500 && took < 4_500, `${took} ms`);
});

test("only a public address is read", async () => {
  net.stop();
  let connected = 0;
  const get = https.get, spy = mock.method(https, "get", ((...args: Parameters<typeof get>) => get(...args).on("socket", (s) => s.on("connect", () => { connected++; }))) as never);
  try { assert.equal(await findClient(CLAUDE.id, CLAUDE.back, { resolve: async () => [{ address: "127.0.0.1", family: 4 }] }), "unreachable"); } finally { spy.mock.restore(); }
  assert.equal(connected, 0);
});
