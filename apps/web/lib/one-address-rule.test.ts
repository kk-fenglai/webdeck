// Which address a request came from, and the rule that keeps the next count of requests from trusting a header of its own choice.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { clientIp } from "./client-ip";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (code: string, filePath = "app/api/new/route.ts") => (await eslint.lintText(code, { filePath }))[0].messages.map((m) => m.message).join("\n");

test("reading a visitor's address from a header is refused, with what to use", async () => {
  for (const code of [
    "export const a = (req) => req.headers.get(\"x-forwarded-for\");",
    "export const a = (h) => h.get(\"X-Real-IP\");",
    "export const a = (h) => h[`x-vercel-forwarded-for`];",
    "const NAME = \"cf-connecting-ip\"; export const a = (h) => h.get(NAME);",
    "export const a = (h) => h.get(\"x-allpage-visitor\");",
    "export const a = (h) => h.get(\"X-Allpage-Proxy\");",
  ]) assert.match(await told(code), /clientIp/, code);
});

test("other headers pass, and so does the one place", async () => {
  assert.equal(await told("export const a = (h) => [h.get(\"x-vercel-ip-country\"), h.get(\"x-forwarded-proto\"), h.has(\"x-action-forwarded\")];"), "");
  assert.equal(await told("export const a = (h) => h.get(\"x-forwarded-for\");", "lib/client-ip.ts"), "");
});

test("the address is the first the host names, or else the other header's, or none", () => {
  assert.equal(clientIp(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1", "x-real-ip": "10.0.0.2" })), "203.0.113.9");
  assert.equal(clientIp(new Headers({ "x-real-ip": " 203.0.113.9 " })), "203.0.113.9");
  assert.equal(clientIp(new Headers()), null);
});

const SECRET = "made-up-for-this-test", PROXY = "192.0.2.1", VISITOR = "203.0.113.9";
afterEach(() => { delete process.env.PROXY_SECRET; });
/** The address of a request that Vercel got from PROXY, with these headers of ours on it. */
const through = (ours: Record<string, string>) => clientIp(new Headers({ "x-forwarded-for": PROXY, "x-real-ip": PROXY, ...ours }));

test("our own proxy says who the visitor is, and proves itself with the secret", () => {
  process.env.PROXY_SECRET = SECRET;
  for (const visitor of [VISITOR, "2001:db8::7", "::ffff:203.0.113.9"]) assert.equal(through({ "x-allpage-proxy": SECRET, "x-allpage-visitor": visitor }), visitor);
  process.env.PROXY_SECRET = ` ${SECRET}\n`;
  assert.equal(through({ "x-allpage-proxy": SECRET, "x-allpage-visitor": VISITOR }), VISITOR, "pasted with a line break");
});

test("without the right secret the visitor header is not believed", () => {
  process.env.PROXY_SECRET = SECRET;
  for (const given of [undefined, "", "wrong", SECRET.slice(1), `${SECRET}x`, SECRET.toUpperCase()])
    assert.equal(through({ "x-allpage-visitor": VISITOR, ...(given === undefined ? {} : { "x-allpage-proxy": given }) }), PROXY, String(given));
  assert.equal(through({}), PROXY, "a direct visitor");
});

test("while no secret is set, nothing a request sends counts as one", () => {
  for (const set of [undefined, "", "  "]) for (const given of ["", "  ", "undefined", SECRET]) {
    if (set === undefined) delete process.env.PROXY_SECRET; else process.env.PROXY_SECRET = set;
    assert.equal(through({ "x-allpage-proxy": given, "x-allpage-visitor": VISITOR }), PROXY, JSON.stringify([set, given]));
  }
});

test("what is no address from our own proxy is none, and not the proxy's", () => {
  process.env.PROXY_SECRET = SECRET;
  for (const junk of ["", "junk", "203.0.113", "203.0.113.9, 10.0.0.1", "203.0.113.9:443", "[2001:db8::7]"]) assert.equal(through({ "x-allpage-proxy": SECRET, "x-allpage-visitor": junk }), null, junk);
  assert.equal(through({ "x-allpage-proxy": SECRET }), null, "no visitor header");
});
