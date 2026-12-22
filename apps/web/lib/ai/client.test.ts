import "../connector/test-env";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import OpenAI from "openai";
import { ContentFilterFinishReasonError, LengthFinishReasonError } from "openai/core/error";
import { msg, sentence } from "../i18n/errors";
import { AiFailure, AiStalled, AiTimeout, describeAiError, streamText } from "./client";

const thrown = async (work: Promise<unknown>) => work.then(() => assert.fail("did not throw"), (e: unknown) => e);

/** What the employee reads for `e`, and what the server log gets. */
function described(e: unknown) {
  const log = mock.method(console, "error", () => {});
  try { return { shown: describeAiError(e), logged: log.mock.calls.map((c) => c.arguments.join(" ")).join("\n") }; } finally { log.mock.restore(); }
}

test("without a key the employee reads what to do, and the server log names the variable", async () => {
  const before = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const { shown, logged } = described(await thrown(streamText({ system: "s", messages: [], maxTokens: 1 }).next()));
    assert.deepEqual(shown, msg("ai.unavailable"));
    assert.match(logged, /OPENAI_API_KEY is not set/);
  } finally { if (before !== undefined) process.env.OPENAI_API_KEY = before; }
});

test("a rejected key reads the same, and the log says so without quoting the provider's message", () => {
  const { shown, logged } = described(new OpenAI.AuthenticationError(401, undefined, "Incorrect API key provided: part-of-key", new Headers()));
  assert.deepEqual(shown, msg("ai.unavailable"));
  assert.match(logged, /rejected OPENAI_API_KEY \(HTTP 401\)/);
  assert.doesNotMatch(logged, /part-of-key/);
});

test("the message is in both languages and free of setup terms, also after a prefix", () => {
  const translation = msg("translate.failed", { reason: msg("ai.unavailable") });
  for (const s of [sentence("zh", translation), sentence("en", translation), sentence("en", msg("ai.unavailable"))]) assert.doesNotMatch(s, /密钥|配置|API|\bkey\b/i);
  assert.match(sentence("en", translation), /^Translation failed: The AI isn't available/);
});

const h = new Headers({ "x-request-id": "req-1" });
const FAILURES: [name: string, e: unknown, shown: RegExp][] = [
  ["a stream the provider broke off", new OpenAI.APIError(undefined, { code: 502, message: "Network connection lost.", metadata: { provider_name: "Google" } }, undefined, h), /连接中途断了.*请再试一次/],
  ["a stream error without any detail", new OpenAI.APIError(undefined, undefined, undefined, undefined), /连接中途断了/],
  ["an aborted request", new OpenAI.APIUserAbortError(), /连接中途断了/],
  ["no connection", new OpenAI.APIConnectionError({ message: "Connection error.", cause: Object.assign(new Error("x"), { code: "ECONNRESET" }) }), /连不上 AI.*过一会儿再试/],
  ["a timeout", new OpenAI.APIConnectionTimeoutError(), /连不上 AI/],
  ["a rate limit", new OpenAI.RateLimitError(429, { message: "Rate limit exceeded" }, undefined, h), /过一两分钟再试/],
  ["a rate limit while streaming", new OpenAI.APIError(undefined, { code: 429, message: "Rate limit exceeded" }, undefined, h), /过一两分钟再试/],
  ["a rejected request", new OpenAI.BadRequestError(400, { message: "Invalid prompt: SECRET-TEXT" }, undefined, h), /请减少文字或文件/],
  ["no credit left", new OpenAI.APIError(402, { message: "Insufficient credits" }, undefined, h), /额度用完了，请联系网站管理员充值/],
  ["moderation", new OpenAI.PermissionDeniedError(403, { message: "Flagged: SECRET-TEXT", metadata: { flagged_input: "SECRET-TEXT" } }, undefined, h), /换个说法/],
  ["a server error", new OpenAI.InternalServerError(503, { message: "Service unavailable" }, undefined, h), /请再试一次.*联系网站管理员/],
  ["an error object without a message", new OpenAI.InternalServerError(500, { input: "SECRET-TEXT" }, undefined, h), /请再试一次/],
  ["a silent model", new AiStalled(), /不是你的问题，请过几分钟再试/],
  ["the end of the time", new AiTimeout(), /请减少材料或页数/],
  ["an answer over its limit", new LengthFinishReasonError(), /请减少内容/],
  ["a filtered answer", new ContentFilterFinishReasonError(), /换个说法/],
  ["anything else", new TypeError("terminated: SECRET-TEXT"), /请再试一次/],
  ["not even an error", undefined, /请再试一次/],
];

test("every failure says what to do in both languages, without the provider's words", () => {
  for (const [name, e, expected] of FAILURES) {
    const { shown } = described(e);
    assert.match(sentence("zh", shown), expected, name);
    assert.doesNotMatch(sentence("zh", shown), /undefined|null|接口|[a-z]{3}/, name);
    for (const s of [sentence("en", shown), sentence("en", msg("translate.failed", { reason: shown }))]) {
      assert.doesNotMatch(s, /[\u4e00-\u9fff：]|undefined/, name);
      assert.match(s, /[Pp]lease/, name);
    }
  }
});

test("the server log names the cause and never quotes what was sent", () => {
  for (const [name, e] of FAILURES) assert.doesNotMatch(described(e).logged, /SECRET-TEXT/, name);
  const log = mock.method(console, "error", () => {});
  describeAiError(FAILURES[0][1], { stage: "draft", deck: "d1", afterMs: 66_000, chars: 12 });
  const [label, line] = log.mock.calls[0].arguments as [string, string];
  log.mock.restore();
  assert.equal(label, "[webdeck] AI call failed");
  const { model, stack, ...rest } = JSON.parse(line);
  assert.ok(model);
  assert.match(stack[0], /client\.test\.ts/);
  assert.deepEqual(rest, { stage: "draft", deck: "d1", afterMs: 66_000, chars: 12, error: "APIError", http: "stream", code: 502, provider: "Google", requestId: "req-1" });
  assert.equal(JSON.parse(described(FAILURES[3][1]).logged.replace(/^.*?failed /, "")).cause, "ECONNRESET");
});

test("no failure puts a fragment of the key in the log or in what the person reads, whatever its status", () => {
  const message = "Incorrect API key provided: FAKE-KEY-PART";
  const errors = [401, 402, 403, 404, 429, 500, 502].flatMap((status) => [
    OpenAI.APIError.generate(status, { error: { message, code: status } }, undefined, h),
    // reported while streaming: no HTTP status, only the provider's code
    new OpenAI.APIError(undefined, { message, code: status }, undefined, h),
  ]);
  errors.push(new OpenAI.APIError(undefined, { message, code: "invalid_api_key" }, undefined, h), new OpenAI.APIError(undefined, { message, code: message, type: message }, undefined, h),
    new OpenAI.APIError(undefined, undefined, message, h), new OpenAI.APIConnectionError({ message, cause: new Error(message) }));
  for (const e of errors) {
    const { shown, logged } = described(e);
    assert.doesNotMatch(JSON.stringify(shown) + logged, /FAKE-KEY-PART/, `${e.status} ${e.code}`);
    assert.match(logged, /"provider":"[^"]+"/);
  }
  assert.match(described(errors[1]).logged, /"http":"stream".*"code":401/);
});

test("a failure that already has its reason is passed on as it is and logged once", () => {
  assert.deepEqual(described(new AiFailure(msg("ai.interrupted"))), { shown: msg("ai.interrupted"), logged: "" });
});
