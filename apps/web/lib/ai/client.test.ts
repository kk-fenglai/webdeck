import "../connector/test-env";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import OpenAI from "openai";
import { translateMsg } from "../i18n/core";
import { AI_UNAVAILABLE, describeAiError, openai } from "./client";

const thrown = (f: () => unknown) => { try { f(); } catch (e) { return e; } assert.fail("did not throw"); };

/** What the employee reads for `e`, and what the server log gets. */
function described(e: unknown) {
  const log = mock.method(console, "error", () => {});
  try { return { shown: describeAiError(e), logged: log.mock.calls.map((c) => c.arguments.join(" ")).join("\n") }; } finally { log.mock.restore(); }
}

test("without a key the employee reads what to do, and the server log names the variable", () => {
  const before = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const { shown, logged } = described(thrown(openai));
    assert.equal(shown, AI_UNAVAILABLE);
    assert.match(logged, /OPENAI_API_KEY is not set/);
  } finally { if (before !== undefined) process.env.OPENAI_API_KEY = before; }
});

test("a rejected key reads the same, and the log says so without quoting the provider's message", () => {
  const { shown, logged } = described(new OpenAI.AuthenticationError(401, undefined, "Incorrect API key provided: part-of-key", new Headers()));
  assert.equal(shown, AI_UNAVAILABLE);
  assert.match(logged, /rejected OPENAI_API_KEY \(HTTP 401\)/);
  assert.doesNotMatch(logged, /part-of-key/);
});

test("the message is in both languages and free of setup terms, also after a prefix", () => {
  for (const s of [AI_UNAVAILABLE, translateMsg("en", AI_UNAVAILABLE), translateMsg("en", "翻译失败：" + AI_UNAVAILABLE)]) assert.doesNotMatch(s, /密钥|配置|API|\bkey\b/i);
  assert.match(translateMsg("en", "翻译失败：" + AI_UNAVAILABLE), /^Translation failed: The AI isn't available/);
});

test("other failures keep their own message", () => assert.equal(described(new Error("模型输出无法解析")).shown, "模型输出无法解析"));
