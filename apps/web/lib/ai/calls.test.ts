// What a call does when the provider refuses, or is full: against a service in this process, on a clock the test moves.
import { END, HELD, SPENT, TOO_BIG, logged, play, provide, refuse, requests, stopClock, stream, whole, type Answer } from "./fake-provider.test";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { msg, sentence, type Message } from "../i18n/errors";
import { complete, describeAiError, describeImage, newTrace, streamText, structured, type CallOpts, type Pause } from "./client";

before(() => stopClock());

type Got = { text: string; stop: string | null; said: Message | null };
const ask = async (call: CallOpts = {}): Promise<Got> => {
  const got: Got = { text: "", stop: null, said: null };
  try {
    for await (const p of streamText({ system: "s", messages: [{ role: "user", content: "SECRET-PROMPT" }], maxTokens: 100, ...call })) if (typeof p === "string") got.text += p; else got.stop = p.stop;
  } catch (e) { got.said = describeAiError(e, { stage: "slides", deck: "d1" }); }
  return got;
};
const Reply = z.object({ ok: z.boolean() });
const pictureCall = { system: "s", text: "SECRET-PROMPT", mime: "image/png", data: new Uint8Array([1]), maxTokens: 700 };
/** Each way a call is made, with an answer it accepts. */
const WAYS: Record<string, { call: (o?: CallOpts) => Promise<unknown>; good: Answer }> = {
  "streamed text": { call: async (o) => { const g = await ask(o); if (g.said) throw Object.assign(new Error(), { said: g.said }); return g.text; }, good: stream("fine", END) },
  "streamed JSON": { call: async (o) => (await structured(Reply, { name: "r", system: "s", user: "SECRET-PROMPT", maxTokens: 100, ...o })).parsed, good: stream('{"ok":', "true}", END) },
  "one piece": { call: async (o) => (await describeImage({ ...pictureCall, ...o })).text, good: whole("fine") },
};
const saidBy = async (work: Promise<unknown>): Promise<Message | null> => work.then(() => null, (e) => (e as { said?: Message }).said ?? describeAiError(e, { stage: "vision" }));

const NO_FIELDS = { message: "SECRET-WORDS" };
const KINDS: [name: string, answer: Answer, said: Message, step: string, codes: object][] = [
  ["one request over the whole budget", TOO_BIG, msg("ai.creditShort"), "AI credit does not cover this one request", { reason: "weight_exceeds_budget", limitSource: "openrouter_credits" }],
  ["credit used up", SPENT, msg("ai.noCredit"), "AI credit is used up", { limitSource: "openrouter_credits" }],
  ["another provider's 402", refuse(402, NO_FIELDS), msg("ai.noCredit"), "AI credit is used up", {}],
  ["a budget", refuse(403, { ...NO_FIELDS, code: 403, metadata: { limit_source: "openrouter_guardrail_budget", scope: "member", limit_usd: 50, spend_usd: 52 } }), msg("ai.noCredit"), "AI credit is used up", { limitSource: "openrouter_guardrail_budget" }],
  ["the key's limit", refuse(403, { ...NO_FIELDS, metadata: { limit_source: "openrouter_key_limit" } }), msg("ai.noCredit"), "AI credit is used up", { limitSource: "openrouter_key_limit" }],
  ["moderation", refuse(403, { ...NO_FIELDS, metadata: { reasons: ["SECRET-WORDS"], flagged_input: "SECRET-PROMPT", provider_name: "Google" } }), msg("ai.refused"), "AI declined the content", { provider: "Google" }],
  ["a content filter", refuse(403, { ...NO_FIELDS, metadata: { error_type: "content_policy_violation" } }), msg("ai.refused"), "AI declined the content", { reason: "content_policy_violation" }],
  ["another provider's 403", refuse(403, NO_FIELDS), msg("ai.unavailable"), "AI call failed", {}],
  ["no such model", refuse(404, NO_FIELDS), msg("ai.unavailable"), "AI call failed", {}],
  ["a rejected key", refuse(401, NO_FIELDS), msg("ai.unavailable"), "AI is unavailable: the provider rejected OPENAI_API_KEY (HTTP 401)", {}],
  ["a code nobody knows", refuse(402, { ...NO_FIELDS, metadata: { reason: "SECRET-WORDS and more", limit_source: "SECRET" } }), msg("ai.noCredit"), "AI credit is used up", { reason: "other", limitSource: "other" }],
];

test("each refusal is told apart, asked once, and logged by its codes alone, however the call is made", async () => {
  for (const [name, answer, said, step, codes] of KINDS) for (const [way, { call }] of Object.entries(WAYS)) {
    provide([answer]);
    const { result, lines, raw } = await logged(() => play(saidBy(call())));
    assert.deepEqual(result, said, `${name}, ${way}`);
    assert.equal(requests.length, 1, `${name}, ${way}: waiting is of no use`);
    assert.deepEqual(lines.map((l) => l.step), [step], `${name}, ${way}`);
    const { reason, limitSource, provider } = lines[0].at;
    assert.deepEqual({ reason, limitSource, provider: provider === "Google" ? provider : undefined }, { reason: undefined, limitSource: undefined, provider: undefined, ...codes }, `${name}, ${way}`);
    assert.doesNotMatch(raw, /SECRET|1\.23|\b5[02]\b/, `${name}, ${way}`);
  }
});

test("the words for used-up credit name the site administrator, and no provider, amount or company administrator", () => {
  assert.match(sentence("zh", msg("ai.noCredit")), /^网站的 AI 额度用完了，请联系网站管理员充值/);
  for (const code of ["ai.noCredit", "ai.creditShort", "ai.queueFull", "ai.timeout"] as const) {
    assert.doesNotMatch(sentence("zh", msg(code)), /OpenRouter|余额|美元|\$|公司管理员/, code);
    assert.doesNotMatch(sentence("en", msg(code)), /OpenRouter|balance|\$|company admin/i, code);
  }
  assert.notEqual(sentence("en", msg("ai.noCredit")), sentence("en", msg("ai.queueFull")));
});

test("credit held by other requests: waits as long as asked, says so, and the answer arrives whole and once", async () => {
  for (const [way, { call, good }] of Object.entries(WAYS)) {
    provide([HELD("20"), HELD("5"), good]);
    const pauses: (Pause | null)[] = [];
    const trace = newTrace();
    const from = Date.now();
    const { result, lines } = await logged(() => play(call({ onPause: (p) => pauses.push(p), trace, at: { stage: "slides", deck: "d1" } })));
    assert.deepEqual(result, way === "streamed JSON" ? { ok: true } : "fine", way);
    assert.deepEqual(pauses, ["queued", null, "queued", null], way);
    assert.ok(requests[1].at - from >= 20_000 && requests[1].at - from <= 25_000, `${way}: ${requests[1].at - from}`);
    assert.ok(trace.waitedMs >= 25_000 && trace.requests === 3, way);
    assert.deepEqual(lines.map((l) => [l.step, l.at.deck, l.at.reason]), [["AI call is waiting: requests in progress hold the credit", "d1", "in_flight_budget_exhausted"]], way);
  }
});

test("a 402 with only a Retry-After waits too, also when that is a date", async () => {
  const from = Date.now();
  provide([refuse(402, NO_FIELDS, { "retry-after": new Date(from + 30_000).toUTCString() }), stream("fine", END)]);
  assert.equal((await logged(() => play(ask()))).result.text, "fine");
  assert.ok(requests[1].at - from >= 29_000, `${requests[1].at - from}`);
});

test("waiting has two ends, a number of times and a time, and then says that it was the queue", async () => {
  for (const { call } of Object.values(WAYS)) {
    provide([], HELD("2"));
    const often = await logged(() => play(saidBy(call())));
    assert.deepEqual(often.result, msg("ai.queueFull"));
    assert.equal(requests.length, 4);
    assert.equal(often.lines.at(-1)?.step, "AI credit is held by requests in progress");

    provide([], HELD("60"));
    const from = Date.now();
    const late = await logged(() => play(saidBy(call({ retryUntil: from + 100_000 }))));
    assert.deepEqual(late.result, msg("ai.queueFull"));
    assert.equal(requests.length, 2, "a second minute would end after the limit, so it is not begun");
    assert.ok(Date.now() - from < 100_000);
  }
});

test("a stop ends the wait at once, and nothing is sent again", async () => {
  for (const { call } of Object.values(WAYS)) {
    provide([HELD("60")]);
    const stop = new AbortController();
    const from = Date.now();
    await logged(() => play(assert.rejects(call({ signal: stop.signal, onPause: () => setTimeout(() => stop.abort(), 3000) }))));
    assert.ok(Date.now() - from < 10_000, `${Date.now() - from}`);
    assert.equal(requests.length, 1);
  }
});

test("several calls held back together each get their own answer", async () => {
  let busy = 5;
  const answer: Answer = (res, call) => (busy-- > 0 ? HELD("10")(res, call) : stream(String(call.body.messages[1].content), END)(res, call));
  provide([], answer);
  const one = async (n: number) => { let t = ""; for await (const p of streamText({ system: "s", messages: [{ role: "user", content: `call ${n}` }], maxTokens: 10 })) if (typeof p === "string") t += p; return t; };
  const { result } = await logged(() => play(Promise.all([1, 2, 3, 4, 5].map(one))));
  assert.deepEqual(result, [1, 2, 3, 4, 5].map((n) => `call ${n}`));
  assert.equal(requests.length, 10);
});

test("a failure in the body of a 200 is a failure of the provider, not a broken answer", async () => {
  provide([(res) => { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "g", error: { code: 402, ...NO_FIELDS } })); }]);
  const { result } = await logged(() => play(saidBy(complete({ model: "m", messages: [] }, {}))));
  assert.deepEqual(result, msg("ai.noCredit"));
});
