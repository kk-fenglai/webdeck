// The rule that keeps publication expiry in one place (closedReason from @/lib/gate), so editor and reader never disagree.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (code: string, filePath = "app/(studio)/slides/[id]/publish-panel.tsx") =>
  (await eslint.lintText(code, { filePath }))[0].messages.map((m) => m.message).join("\n");

test("comparing expiresAt directly is refused, pointing to closedReason", async () => {
  for (const code of [
    "export const a = (pub) => pub.expiresAt < new Date();",
    "export const a = (pub, now) => pub.expiresAt <= now;",
    "export const a = (pub) => pub.expiresAt.getTime() < Date.now();",
    "export const a = (now, pub) => now > pub.expiresAt;",
    "export const a = (expiresAt, now) => expiresAt < now;",
  ]) assert.match(await told(code), /closedReason/, code);
});

test("closedReason and equality checks pass", async () => {
  for (const code of [
    'import { closedReason } from "@/lib/gate"; export const a = (pub) => closedReason(pub) === "expired";',
    "export const a = (pub, end) => pub.expiresAt.getTime() !== end.getTime();",
    "export const a = (pub) => Boolean(pub.expiresAt);",
  ]) assert.equal(await told(code), "", code);
});
