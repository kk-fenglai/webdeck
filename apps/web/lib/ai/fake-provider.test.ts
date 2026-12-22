// No tests of its own; named as one because only tests may open a port or replace the log. Imported first by tests of the AI calls: an OpenAI-compatible service in this process that answers as the test says,
// and a clock the test moves. No request leaves the machine.
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mock } from "node:test";

type Body = { model: string; stream?: boolean; max_tokens?: number; messages: { role: string; content: unknown }[] };
/** Answers one request; `gone` turns true when the caller hangs up. */
export type Answer = (res: ServerResponse, call: { body: Body; gone: () => boolean }) => void | Promise<void>;

let answers: Answer[] = [];
let fallback: Answer | null = null;
export const requests: { body: Body; headers: IncomingHttpHeaders; at: number; gone: () => boolean }[] = [];

const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    let gone = false;
    res.on("close", () => { gone = !res.writableFinished; });
    const call = { body: JSON.parse(raw) as Body, gone: () => gone };
    requests.push({ ...call, headers: req.headers, at: Date.now() });
    const answer = answers.shift() ?? fallback;
    if (!answer) { res.writeHead(500).end(); throw new Error("the provider was asked once more than expected"); }
    void answer(res, call);
  });
});
server.listen(0);
server.unref();
process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
process.env.OPENAI_API_KEY = "not-a-key";
process.env.OPENAI_MODEL = "test/model";
delete process.env.OPENAI_VISION_MODEL;
delete process.env.OPENAI_MAX_TOKENS;
process.env.WEBDECK_AI_MOCK = "0";
process.env.DATABASE_URL ??= "postgres://unused.invalid/none";

/** The next requests are answered by these, in order. `after` answers every one beyond them; without it such a request is an error. */
export function provide(next: Answer[], after: Answer | null = null) {
  answers = [...next];
  fallback = after;
  requests.length = 0;
}

export const refuse = (status: number, error: object, headers: Record<string, string> = {}): Answer => (res) => {
  res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify({ error }));
};
const credit = (reason: string | undefined, limit_source: string, headers = {}) =>
  refuse(402, { code: 402, message: "SECRET-WORDS: $1.23 left", metadata: { reason, limit_source, remedy_hint: "SECRET-WORDS" } }, headers);
/** The refusals as docs/api/reference/limits and errors-and-debugging of OpenRouter give them. */
export const HELD = (retryAfter = "20") => credit("in_flight_budget_exhausted", "openrouter_in_flight_budget", { "retry-after": retryAfter });
export const TOO_BIG = credit("weight_exceeds_budget", "openrouter_credits");
export const SPENT = credit(undefined, "openrouter_credits");

export const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const KEEP_ALIVE = Symbol("keep-alive");
type Part = string | number | typeof KEEP_ALIVE | { thinks: string } | { finish: string } | { error: object };
const chunk = (delta: object, finish_reason: string | null = null, more: object = {}) => `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }], ...more })}\n\n`;

/**
 * Streams text; a number waits so many ms, and the stream stays open after the last part unless that is `finish` or `error`.
 * Goes on sending after the caller hung up, as a provider may.
 */
export const stream = (...parts: Part[]): Answer => async (res) => {
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(chunk({ role: "assistant", content: "" }));
  for (const p of parts) {
    if (typeof p === "number") await pause(p);
    else if (p === KEEP_ALIVE) res.write(": OPENROUTER PROCESSING\n\n");
    else if (typeof p === "string") res.write(chunk({ content: p }));
    else if ("thinks" in p) res.write(chunk({ content: "", reasoning: p.thinks }));
    else if ("error" in p) res.end(chunk({ content: "" }, "error", { error: p.error }));
    else {
      res.write(chunk({}, p.finish));
      res.end(`data: ${JSON.stringify({ id: "c", choices: [], usage: { prompt_tokens: 100, completion_tokens: 50 } })}\n\ndata: [DONE]\n\n`);
    }
  }
};
export const END = { finish: "stop" };
/** Takes the request and never answers. */
export const SILENT: Answer = () => {};
export const whole = (content: string): Answer => (res) => {
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
};

const realTimeout = setTimeout;
/** From here on time stands still until `play` moves it. */
export const stopClock = () => mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-22T19:00:00Z") });
/** Moves time on, in steps the network can keep up with, until `work` ends. */
export async function play<T>(work: Promise<T>, step = 1000): Promise<T> {
  let done = false;
  const end = () => { done = true; };
  work.then(end, end);
  for (let steps = 0; ; steps++) {
    await new Promise((r) => realTimeout(r, 4));
    if (done) return work;
    if (steps > 2000) throw new Error("still not done after a long time");
    mock.timers.tick(step);
  }
}
/** A turn's clock on the test's time: AbortSignal.timeout runs on the real one. */
export const testClock = {
  now: () => Date.now(),
  deadline: (ms: number) => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException("late", "TimeoutError")), ms); return c.signal; },
};

/** The server log's lines while `work` runs, parsed. */
export async function logged<T>(work: () => Promise<T>): Promise<{ result: T; lines: { step: string; at: Record<string, unknown> }[]; raw: string }> {
  const log = mock.method(console, "error", () => {});
  try {
    const result = await work();
    const calls = log.mock.calls.map((c) => c.arguments as [string, string?]);
    return { result, lines: calls.map(([step, at]) => ({ step: step.replace("[webdeck] ", ""), at: at ? JSON.parse(at) : {} })), raw: JSON.stringify(calls) };
  } finally { log.mock.restore(); }
}
