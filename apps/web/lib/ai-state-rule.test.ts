// The rule that keeps the next page from deciding by itself whether the AI can be used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (code: string, filePath = "app/(admin)/new/page.tsx") => (await eslint.lintText(code, { filePath }))[0].messages.map((m) => m.message).join("\n");

test("looking for the key, comparing the reason or asking only for the key is refused, with what to use", async () => {
  for (const code of [
    "export const a = !!process.env.OPENAI_API_KEY;",
    "export const a = process.env[\"OPENAI_API_KEY\"];",
    "const { OPENAI_API_KEY } = process.env;\nexport const a = OPENAI_API_KEY;",
    "export const a = (m) => m.code === \"ai.unavailable\";",
    "export const a = (m) => m.code === `ai.unavailable`;",
    "import { aiConfigured } from \"@/lib/ai/client\";\nexport const a = aiConfigured();",
    "import { aiConfigured as can } from \"../lib/ai/client\";\nexport const a = can();",
  ]) assert.ok((await told(code)).includes("aiState"), code);
  assert.ok((await told("import { aiConfigured } from \"@/lib/ai/client\";\nexport const a = aiConfigured();", "app/(admin)/home/page.tsx")).includes("aiState"), "the home page is no exception");
});

test("asking aiState passes, and so do the files that decide", async () => {
  assert.equal(await told("import { aiState } from \"@/lib/ai/client\";\nexport const a = async () => (await aiState()) === \"ok\";"), "");
  assert.equal(await told("export const a = process.env.OPENAI_API_KEY;", "lib/ai/client.ts"), "");
});
