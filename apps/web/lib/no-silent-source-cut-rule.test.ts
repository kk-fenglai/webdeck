// Regression guard: uploaded material must never be silently truncated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd, overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (code: string, filePath = "lib/ai/page.ts") => (await eslint.lintText(code, { filePath }))[0].messages.map((m) => m.message).join("\n");

test("silent truncation markers and duplicate MAX_SOURCE_CHARS enforcement are refused", async () => {
  for (const code of [
    'export const a = "(来源文字过长，后面的内容没有发送)";',
    'export const a = `(内容过长，已截断)`;',
    'import { SOURCE_TRUNCATED } from "@/lib/slides/source-text"; export const a = SOURCE_TRUNCATED;',
    'import { MAX_SOURCE_CHARS } from "@/lib/slides/source-text"; export const a = MAX_SOURCE_CHARS;',
  ]) assert.ok((await told(code)).includes("prepareSources"), code);
});

test("source-text.ts and connector/limits.ts may use MAX_SOURCE_CHARS, and normal prompt code passes", async () => {
  assert.equal(await told('export const MAX_SOURCE_CHARS = 800_000;', "lib/slides/source-text.ts"), "");
  assert.equal(await told('import { MAX_SOURCE_CHARS } from "../slides/source-text"; export const MAX_TEXT_CHARS = MAX_SOURCE_CHARS;', "lib/connector/limits.ts"), "");
  assert.equal(await told('import { attachmentsText } from "@/lib/slides/source-text"; export const f = attachmentsText;', "lib/ai/page.ts"), "");
});
