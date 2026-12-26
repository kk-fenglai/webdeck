// The rule that keeps the next count of requests from trusting a header of its own choice.
import { test } from "node:test";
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
