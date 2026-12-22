// What a call does when the provider refuses, is full, or goes silent: against a service in this process, on a clock the test moves.
import { END, HELD, KEEP_ALIVE, SILENT, SPENT, TOO_BIG, logged, play, provide, refuse, requests, stopClock, stream, whole, type Answer } from "./fake-provider.test";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { msg, sentence, type Message } from "../i18n/errors";
import { complete, describeAiError, describeImage, FIRST_SIGN_MS, newTrace, NEXT_SIGN_MS, streamText, structured, type CallOpts, type Pause } from "./client";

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
  for (const code of ["ai.noCredit", "ai.creditShort", "ai.queueFull", "ai.stalled", "ai.timeout"] as const) {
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

const elapsed = async (answer: Answer) => {
  provide([answer]);
  const from = Date.now();
  const got = await play(ask());
  return { ...got, took: Date.now() - from, gone: requests[0].gone };
};

test("a model that sends nothing, or only keep-alives, is given up after the first limit and cancelled", async () => {
  const alive = Array.from({ length: 60 }, () => [KEEP_ALIVE, 5000] as const).flat();
  for (const answer of [SILENT, stream(), stream(...alive)]) {
    const got = await elapsed(answer);
    assert.deepEqual([got.stop, got.text, got.said], ["stalled", "", null]);
    assert.ok(got.took >= FIRST_SIGN_MS && got.took <= FIRST_SIGN_MS + 5000, `${got.took}`);
    assert.ok(got.gone(), "the request is hung up");
  }
});

test("a slow model is left alone: the slowest start seen on the live site, and a long thought", async () => {
  assert.deepEqual((await elapsed(stream(115_000, "late", END))).text, "late");
  const thought = Array.from({ length: 6 }, () => [30_000, { thinks: "hm" }] as const).flat();
  const trace = newTrace();
  provide([stream(...thought, "late", END)]);
  assert.equal((await play(ask({ trace }))).text, "late");
  assert.ok(trace.signMs! < 35_000 && trace.textMs! >= 180_000, JSON.stringify(trace));
});

test("a stream that stops halfway ends as stalled, and what it sends later never arrives", async () => {
  const got = await elapsed(stream("one ", 2000, "two ", NEXT_SIGN_MS + 20_000, "GHOST", END));
  assert.deepEqual([got.stop, got.text], ["stalled", "one two "]);
  assert.ok(got.took < NEXT_SIGN_MS + 10_000, `${got.took}`);
});

test("a stream that ends without saying it is finished is not taken for a whole answer", async () => {
  provide([(res) => { void stream("half")(res, { body: { model: "", messages: [] }, gone: () => false }); setTimeout(() => res.end(), 1000); }]);
  assert.equal((await play(ask())).stop, "stalled");
});

test("a JSON answer is asked for once more after a silence, and only once", async () => {
  provide([stream('{"ok":fa', NEXT_SIGN_MS * 3), WAYS["streamed JSON"].good]);
  const pauses: (Pause | null)[] = [];
  assert.deepEqual(await play(WAYS["streamed JSON"].call({ onPause: (p) => pauses.push(p) })), { ok: true });
  assert.deepEqual(pauses, ["asked-again"]);

  provide([], SILENT);
  const { result, lines } = await logged(() => play(saidBy(WAYS["streamed JSON"].call())));
  assert.deepEqual(result, msg("ai.stalled"));
  assert.equal(requests.length, 2);
  assert.equal(lines.at(-1)?.step, "AI stopped answering");
});

test("a stop while the model writes ends the call and is not taken for its end", async () => {
  provide([stream("one", 60_000)]);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 5000);
  const got = await logged(() => play(ask({ signal: stop.signal })));
  assert.equal(got.result.stop, null);
});
