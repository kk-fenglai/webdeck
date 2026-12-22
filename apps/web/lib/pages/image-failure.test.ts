import "../connector/test-env";
import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";

// Read when lib/ai/client loads, which resolveImages does on its first call.
process.env.WEBDECK_AI_MOCK = "0";
process.env.OPENAI_API_KEY = "fake-key";
process.env.OPENAI_BASE_URL = "https://user:FAKE-KEY-PART@ai.example.com/v1";

// The AI client keeps the fetch it was made with, so one function stands for the provider in every test.
let respond: () => Promise<Response>;
globalThis.fetch = () => respond();

afterEach(() => mock.restoreAll());

/** Draws one picture through the real code while the provider gives `answer`: the run records, the server log and what the turn gets back. */
async function draw(answer: () => Promise<Response>, signal = new AbortController().signal) {
  const [{ db }, { resolveImages }] = await Promise.all([import("../db"), import("./images")]);
  const records: { status: string; error?: string }[] = [];
  mock.method(db, "insert", () => ({ values: async (row: { status: string; error?: string }) => { records.push(row); } }));
  respond = answer;
  const log = mock.method(console, "error", () => {});
  const result = await resolveImages({ html: '<img data-wd-gen="a cat" data-wd-aspect="4:3" alt="">', deck: { id: "deck-1", orgId: "org-1" }, userId: "u-1", files: new Set(), generate: true, signal });
  return { records, result, logged: log.mock.calls.map((c) => format(...c.arguments)).join("\n") };
}

const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-request-id": "req-1" } });
const rejected = "Incorrect API key provided: FAKE-KEY-PART";

for (const [name, status, code, shown] of [
  ["a rejected key", 401, "invalid_api_key", /AI 暂时用不了/],
  ["no access", 403, 403, /AI 暂时用不了/],
  ["a gateway passing on the refusal as its own failure", 502, 502, /AI 出了点问题/],
] as const) {
  test(`${name}: neither the run record, the log nor the turn quotes the key; the log names provider and code`, async () => {
    const r = await draw(reply(status, { error: { message: rejected, code, metadata: { raw: rejected, provider_name: "Google" } } }));
    assert.equal(r.records.length, 1);
    assert.equal(r.records[0].status, "failed");
    assert.match(r.records[0].error!, shown);
    assert.equal(r.result.failed, 1);
    assert.doesNotMatch(JSON.stringify([r.records, r.result]) + r.logged, /FAKE-KEY-PART|Incorrect API key/);
    for (const part of [`"http":${status}`, `"code":${JSON.stringify(code)}`, '"provider":"Google"', '"stage":"image"', '"requestId":"req-1"']) assert.ok(r.logged.includes(part), part);
  });
}

test("a provider that does not name itself is logged by the host of its address, without credentials", async () => {
  const r = await draw(reply(500, { error: { message: rejected } }));
  assert.match(r.logged, /"provider":"ai\.example\.com"/);
  assert.doesNotMatch(r.logged, /FAKE-KEY-PART/);
});

test("an answer without a picture says so in the run record", async () => {
  const r = await draw(reply(200, { choices: [{ message: { content: rejected } }] }));
  assert.equal(r.records[0].error, "图片模型没有返回图片");
  assert.doesNotMatch(r.logged, /FAKE-KEY-PART/);
});

test("a picture stopped with the turn is recorded as stopped, not as an AI failure", async () => {
  for (const [reason, recorded] of [[undefined, "aborted"], [new DOMException("late", "TimeoutError"), "timeout"]] as const) {
    const r = await draw(reply(200, {}), AbortSignal.abort(reason));
    assert.equal(r.records[0].error, recorded);
    assert.doesNotMatch(r.logged, /AI call failed/);
    mock.restoreAll();
  }
});
