import OpenAI from "openai";
import { ContentFilterFinishReasonError, LengthFinishReasonError } from "openai/core/error";
import { zodResponseFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { db } from "@/lib/db";
import { generations } from "@/lib/db/schema";
import { filled } from "@/lib/env";
import { logFailure, UserError, type At } from "@/lib/errors";
import { msg, type Message } from "@/lib/i18n/errors";

/**
 * Every call goes to one OpenAI-compatible endpoint: OpenRouter by default, so any model it lists (Gemini, Claude, DeepSeek…)
 * is a matter of OPENAI_MODEL. Point OPENAI_BASE_URL elsewhere to use another compatible provider.
 */
const BASE_URL = filled(process.env.OPENAI_BASE_URL) ?? "https://openrouter.ai/api/v1";
export const MODEL = filled(process.env.OPENAI_MODEL) ?? "google/gemini-4-neon";
/** The model that is sent pictures; it must accept image input. */
export const VISION_MODEL = filled(process.env.OPENAI_VISION_MODEL) ?? MODEL;
/** The model that draws page images; it must output images through chat completions. */
export const IMAGE_MODEL = filled(process.env.OPENAI_IMAGE_MODEL) ?? "google/gemini-nano-banana-3";
export const MOCK = process.env.WEBDECK_AI_MOCK === "1";

export type Usage = { input_tokens: number; output_tokens: number };

/** The output tokens to ask for: what the call wants, within OPENAI_MAX_TOKENS when the provider caps one reply. */
export function maxTokens(wanted: number) {
  return Math.min(wanted, Number(process.env.OPENAI_MAX_TOKENS) || wanted);
}

/** A failed call whose reason for the person is already known; describeAiError returns it as it is. */
export class AiFailure extends UserError {}

class AiNotConfigured extends Error {
  constructor() { super("OPENAI_API_KEY is not set"); }
}

/** The model sent nothing for too long, or its stream ended without saying that the answer is finished. */
export class AiStalled extends Error {
  name = "AiStalled"; // a production build shortens class names
  constructor() { super("the model went silent"); }
}

/** The entry's own time ran out while the model was working. */
export class AiTimeout extends Error {
  name = "AiTimeout";
  constructor() { super("the time for this call ran out"); }
}

let reported = false;
/** True when calls can be made (an API key is configured, or mock mode is on). When not, says why in the server log once. */
export function aiAvailable() {
  const available = MOCK || !!process.env.OPENAI_API_KEY;
  if (!available && !reported) {
    reported = true;
    logFailure("AI is unavailable: OPENAI_API_KEY is not set");
  }
  return available;
}

let _client: OpenAI | null = null;
/** Not exported: a call goes through streamText, structured, describeImage or complete, which wait for held credit. */
function openai() {
  if (!process.env.OPENAI_API_KEY) throw new AiNotConfigured();
  if (!_client) _client = new OpenAI({ baseURL: BASE_URL, apiKey: process.env.OPENAI_API_KEY, timeout: 10 * 60_000, maxRetries: 2 });
  return _client;
}

const usageOf = (u?: OpenAI.CompletionUsage | null): Usage | null => (u ? { input_tokens: u.prompt_tokens, output_tokens: u.completion_tokens } : null);

// ---------- why the provider refused, and whether waiting helps ----------

/**
 * The words OpenRouter gives for a refusal (docs/api/reference/limits and errors-and-debugging). Only these reach the log:
 * anything else a provider puts in the same field could be its own sentence.
 */
const IN_FLIGHT = { reason: "in_flight_budget_exhausted", source: "openrouter_in_flight_budget" };
const TOO_BIG = "weight_exceeds_budget";
const DECLINED = ["content_policy_violation", "refusal"];
const REASONS = [IN_FLIGHT.reason, TOO_BIG, ...DECLINED, "payment_required", "permission_denied"];
const BUDGETS = ["openrouter_guardrail_budget", "openrouter_workspace_budget", "openrouter_key_limit"];
const LIMIT_SOURCES = [IN_FLIGHT.source, "openrouter_credits", ...BUDGETS];
const oneOf = (words: string[], v: unknown) => (typeof v === "string" ? (words.includes(v) ? v : "other") : undefined);

const metadataOf = (e: InstanceType<typeof OpenAI.APIError>) => ((e.error as { metadata?: Record<string, unknown> | null } | undefined)?.metadata ?? {});
/** The HTTP status, or the code of an error sent while streaming, which is one with some providers (OpenRouter). */
const statusOf = (e: InstanceType<typeof OpenAI.APIError>) => e.status ?? (Number(e.code) || undefined);

/**
 * Why a call was refused, where the status alone does not say:
 * - "held": requests in progress hold the credit; it comes back when they end, so waiting helps.
 * - "tooBig": this one request is estimated to cost more than may be held at all; waiting does not help.
 * - "spent": the credit, a budget or the key's limit is used up.
 * - "content": what was sent or written was declined.
 * Null for everything else, and for a 403 of a provider that sends none of these fields.
 */
function refusalOf(e: unknown): "held" | "tooBig" | "spent" | "content" | null {
  if (!(e instanceof OpenAI.APIError)) return null;
  const status = statusOf(e);
  const { reason, limit_source, error_type, reasons, flagged_input, patterns } = metadataOf(e);
  if (status === 402) {
    if (reason === TOO_BIG) return "tooBig";
    return reason === IN_FLIGHT.reason || limit_source === IN_FLIGHT.source || e.headers?.get("retry-after") ? "held" : "spent";
  }
  if (status !== 403) return null;
  if (BUDGETS.includes(limit_source as string)) return "spent";
  return DECLINED.includes(error_type as string) || Array.isArray(reasons) || Array.isArray(patterns) || typeof flagged_input === "string" ? "content" : null;
}

/** A call held back is sent again at most this often. */
const MAX_WAITS = 3;
/** The wait when the provider says that waiting helps but not for how long. */
const DEFAULT_WAIT_MS = 10_000;

/** How long the provider asks to wait: seconds or a date, as HTTP allows. Several calls held back together spread out by up to a second. */
function waitMs(e: InstanceType<typeof OpenAI.APIError>): number {
  const asked = e.headers?.get("retry-after")?.trim() ?? "";
  const ms = /^\d+(\.\d+)?$/.test(asked) ? Number(asked) * 1000 : Date.parse(asked) - Date.now();
  return (Number.isFinite(ms) ? Math.max(ms, 1000) : DEFAULT_WAIT_MS) + Math.random() * 1000;
}

// ---------- one call ----------

/** What happened in the calls that made one answer, kept as it happens so that a call that is cut off tells it too. */
export type Trace = {
  /** Requests sent, those refused for credit included. */
  requests: number;
  /** Spent waiting for credit held by other requests. */
  waitedMs: number;
  /** From sending the last request to the first sign of the model, its thinking included, and to the first text. */
  signMs: number | null; textMs: number | null;
};
export const newTrace = (): Trace => ({ requests: 0, waitedMs: 0, signMs: null, textMs: null });
/** The trace as the run log keeps it: numbers only. */
export const traceInput = (t: Trace) => ({ requests: t.requests, ...(t.waitedMs ? { waitedMs: t.waitedMs } : {}), ...(t.signMs !== null ? { signMs: t.signMs } : {}), ...(t.textMs !== null ? { textMs: t.textMs } : {}) });
/** The trace as the server log keeps it. */
export const traceAt = (t: Trace): At => ({ requests: t.requests, waitedMs: t.waitedMs || undefined, signMs: t.signMs ?? "none", textMs: t.textMs ?? "none" });

/** Why nothing is being written: other requests hold the credit, or the model went silent and was asked again. */
export type Pause = "queued" | "asked-again";

/** What every call takes besides its content. */
export type CallOpts = {
  signal?: AbortSignal;
  /** The latest time (Date.now()) at which a request may still be sent again, after a wait or a silence. PATIENCE_MS from the start when left out. */
  retryUntil?: number;
  /** Hears about a pause, and with null that the request is on its way again. */
  onPause?: (pause: Pause | null) => void;
  trace?: Trace;
  /** Where the call is made, for the server log. */
  at?: At;
};

/** How long after its start a call without a deadline of its own may be sent again: past one silence, with half of the host's 300 s left. */
export const PATIENCE_MS = 150_000;
const retryLimit = (o: CallOpts) => o.retryUntil ?? Date.now() + PATIENCE_MS;

/**
 * Sends a request, and sends it again when requests in progress hold the credit: after the time the provider asks for, at
 * most MAX_WAITS times and never past `retryUntil`. Such a request was refused before it reached a model, so sending it
 * again pays for nothing twice. A stop ends the wait at once.
 */
async function whenCreditFrees<T>(send: () => Promise<T>, o: CallOpts & { retryUntil: number; trace: Trace }): Promise<T> {
  for (let waits = 0; ; waits++) {
    try {
      o.trace.requests++;
      return await send();
    } catch (e) {
      if (o.signal?.aborted || refusalOf(e) !== "held") throw e;
      const ms = waitMs(e as InstanceType<typeof OpenAI.APIError>);
      if (waits >= MAX_WAITS || Date.now() + ms > o.retryUntil) throw e;
      if (waits === 0) logFailure("AI call is waiting: requests in progress hold the credit", e, whereOf(e, o.at));
      o.onPause?.("queued");
      await sleep(ms, o.signal);
      o.trace.waitedMs += Math.round(ms);
      o.onPause?.(null);
    }
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(new OpenAI.APIUserAbortError()); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
    if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
  });
}

/**
 * How long a model may send nothing before its first sign. Normal answers started after 40 to 70 s and slow ones after 80
 * to 115 s (measured on the live site, 2026-12-22), and a whole answer takes about 90 s: this kills none of them and
 * leaves a second request time to finish within 280 s.
 */
export const FIRST_SIGN_MS = 120_000;
/** How long it may stop after that. Text arrives several times a second; there is no measurement of longer pauses. */
export const NEXT_SIGN_MS = 45_000;

/**
 * "stalled": the model went silent (FIRST_SIGN_MS, NEXT_SIGN_MS), or the stream ended without a finish reason, so what
 * arrived may be only a part. The request is cancelled, and nothing more of it is passed on.
 */
export type StreamEnd = { stop: "complete" | "truncated" | "refused" | "stalled"; usage: Usage | null };

type Delta = OpenAI.ChatCompletionChunk.Choice.Delta & { reasoning?: unknown; reasoning_content?: unknown; reasoning_details?: unknown };
/**
 * Whether the model itself did something. Its thinking counts. OpenRouter's keep-alive comments do not: they say that
 * OpenRouter is there, not the model, and the SDK drops them. Neither does an opening chunk without content.
 */
const isSign = (d: Delta | undefined) => !!d && [d.content, d.reasoning, d.reasoning_content, d.refusal, d.reasoning_details].some((v) => (Array.isArray(v) ? v.length > 0 : !!v));

async function* streamChat(body: Omit<OpenAI.ChatCompletionCreateParamsStreaming, "model" | "stream" | "stream_options">, o: CallOpts): AsyncGenerator<string | StreamEnd> {
  const trace = o.trace ?? newTrace();
  const silence = new AbortController();
  const signal = o.signal ? AbortSignal.any([o.signal, silence.signal]) : silence.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expectWithin = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => silence.abort(), ms); };
  let usage: Usage | null = null;
  let answering = false;
  try {
    let sentAt = 0;
    const stream = await whenCreditFrees(async () => {
      sentAt = Date.now();
      trace.signMs = trace.textMs = null;
      expectWithin(FIRST_SIGN_MS);
      try {
        return await openai().chat.completions.create({ model: MODEL, stream: true, stream_options: { include_usage: true }, ...body }, { signal });
      } catch (e) {
        clearTimeout(timer);
        throw e;
      }
    }, { ...o, trace, retryUntil: retryLimit(o) });
    answering = true;
    let finish: string | null = null; // some providers send reasons of their own
    let refused = false;
    for await (const chunk of stream) {
      if (signal.aborted) break;
      const choice = chunk.choices?.[0];
      if (isSign(choice?.delta)) {
        trace.signMs ??= Date.now() - sentAt;
        expectWithin(NEXT_SIGN_MS);
      }
      if (choice?.delta?.refusal) refused = true;
      if (choice?.delta?.content) {
        trace.textMs ??= Date.now() - sentAt;
        yield choice.delta.content;
      }
      if (choice?.finish_reason) finish = choice.finish_reason;
      if (chunk.usage) usage = usageOf(chunk.usage);
    }
    // the SDK ends an aborted stream like a finished one
    if (o.signal?.aborted) throw new OpenAI.APIUserAbortError();
    yield { stop: refused || finish === "content_filter" ? "refused" : finish === "length" ? "truncated" : finish === null || finish === "error" ? "stalled" : "complete", usage };
  } catch (e) {
    if (!silence.signal.aborted || o.signal?.aborted) {
      // a connection lost while the answer arrives comes as the runtime's own error, not as one of the SDK's
      throw !answering || e instanceof OpenAI.OpenAIError ? e : Object.assign(new OpenAI.APIError(undefined, undefined, "the stream broke off", undefined), { cause: e });
    }
    yield { stop: "stalled", usage };
  } finally {
    clearTimeout(timer);
  }
}

/** Streams the reply's text, then how it ended. */
export function streamText(opts: { system: string; messages: { role: "user" | "assistant"; content: string }[]; maxTokens: number } & CallOpts): AsyncGenerator<string | StreamEnd> {
  const { system, messages, maxTokens: wanted, ...call } = opts;
  return streamChat({ max_tokens: maxTokens(wanted), messages: [{ role: "system", content: system }, ...messages] }, call);
}

/**
 * One request whose answer must match `schema`. Throws when the model refuses or returns something the schema rejects.
 * It is streamed, so that a silent model is noticed, and then asked once more: nothing of the first answer was used.
 */
export async function structured<S extends z.ZodType>(schema: S, opts: { name: string; system: string; user: string; maxTokens: number } & CallOpts): Promise<{ parsed: z.infer<S>; usage: Usage | null }> {
  const { name, system, user, maxTokens: wanted, ...rest } = opts;
  const call = { ...rest, retryUntil: retryLimit(rest) };
  for (let asked = 1; ; asked++) {
    let text = "";
    let end: StreamEnd | null = null;
    for await (const part of streamChat({
      max_tokens: maxTokens(wanted), response_format: zodResponseFormat(schema, name),
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }, call)) if (typeof part === "string") text += part; else end = part;
    if (end?.stop === "refused") throw new ContentFilterFinishReasonError();
    if (end?.stop === "truncated") throw new LengthFinishReasonError();
    if (end?.stop === "complete") return { parsed: schema.parse(JSON.parse(text)) as z.infer<S>, usage: end.usage };
    if (asked > 1 || Date.now() > call.retryUntil) throw new AiStalled();
    call.onPause?.("asked-again");
  }
}

/** One request answered in one piece: what a picture goes into or comes out of. */
export async function complete(body: OpenAI.ChatCompletionCreateParamsNonStreaming, o: CallOpts & { maxRetries?: number; timeout?: number }): Promise<OpenAI.ChatCompletion> {
  const { maxRetries, timeout } = o;
  return whenCreditFrees(async () => {
    const r = await openai().chat.completions.create(body, { signal: o.signal, ...(maxRetries !== undefined && { maxRetries }), ...(timeout !== undefined && { timeout }) });
    // OpenRouter answers 200 before the model starts, and then reports a failure in the body
    const answer = r as { error?: object; choices?: { error?: object }[] };
    const error = answer.error ?? answer.choices?.[0]?.error;
    if (error) throw new OpenAI.APIError(undefined, error, undefined, undefined);
    return r;
  }, { ...o, trace: o.trace ?? newTrace(), retryUntil: retryLimit(o) });
}

/** Sends one picture with a prompt to VISION_MODEL and returns its text answer. */
export async function describeImage(opts: { system: string; text: string; mime: string; data: Uint8Array; maxTokens: number } & CallOpts): Promise<{ text: string; usage: Usage | null }> {
  const { system, text, mime, data, maxTokens: wanted, ...call } = opts;
  const r = await complete({
    model: VISION_MODEL, max_tokens: maxTokens(wanted),
    messages: [
      { role: "system", content: system },
      { role: "user", content: [
        { type: "image_url", image_url: { url: `data:${mime};base64,${Buffer.from(data).toString("base64")}` } },
        { type: "text", text },
      ] },
    ],
  }, { ...call, maxRetries: 1 });
  return { text: r.choices[0]?.message?.content ?? "", usage: usageOf(r.usage) };
}

export async function logRun(row: { orgId: string; deckId?: string | null; userId?: string | null; kind: typeof generations.$inferInsert.kind; input: Record<string, unknown>; model?: string; usage?: Usage | null; durationMs: number; status: "ok" | "failed"; error?: Message }) {
  try {
    await db.insert(generations).values({
      orgId: row.orgId, deckId: row.deckId ?? null, userId: row.userId ?? null, kind: row.kind, input: row.input, model: row.model ?? (MOCK ? "mock" : MODEL),
      inputTokens: row.usage?.input_tokens ?? null, outputTokens: row.usage?.output_tokens ?? null, durationMs: row.durationMs, status: row.status, error: row.error,
    });
  } catch (e) { logFailure("logRun", e, { kind: row.kind, deck: row.deckId ?? undefined }); }
}

/** True when a structured call stopped at its token limit before the answer was complete. */
export const hitLengthLimit = (e: unknown) => e instanceof LengthFinishReasonError;

/** The host calls go to; only the host, since an address can carry credentials. Names the provider when an error does not. */
const API_HOST = URL.canParse(BASE_URL) ? new URL(BASE_URL).host : undefined;

/** What the server log gets about a failed call: who was asked, how it answered, and the reason codes from the lists above. */
function whereOf(e: unknown, at: At = {}): At {
  const api = e instanceof OpenAI.APIError ? e : null;
  if (!api) return { model: MODEL, ...at };
  const { provider_name: provider, reason, error_type, limit_source } = metadataOf(api);
  return { model: MODEL, ...at,
    // "stream": the provider answered 200 and reported the error while it was writing
    http: api.status ?? (api instanceof OpenAI.APIConnectionError ? "none" : "stream"),
    provider: typeof provider === "string" ? provider.replace(/\s+/g, "-") : API_HOST, requestId: api.requestID ?? undefined,
    reason: oneOf(REASONS, reason ?? error_type), limitSource: oneOf(LIMIT_SOURCES, limit_source),
  };
}

/**
 * What the person reads when a call failed: what happened and what to do, never the provider's own words. The server
 * log gets who failed and how, with `at`, where the call was made. The same reasons stand beside the chat's retry button,
 * after "Translation failed:", under a file in the knowledge base and in what the connector reports, so they name no button.
 */
export function describeAiError(e: unknown, at: At = {}): Message {
  if (e instanceof AiFailure) return e.said;
  if (e instanceof AiNotConfigured) {
    logFailure("AI is unavailable: OPENAI_API_KEY is not set");
    return msg("ai.unavailable");
  }
  const where = whereOf(e, at);
  if (e instanceof AiStalled) { logFailure("AI stopped answering", e, where); return msg("ai.stalled"); }
  if (e instanceof AiTimeout) { logFailure("AI ran out of time", e, where); return msg("ai.timeout"); }
  if (e instanceof OpenAI.AuthenticationError) {
    logFailure("AI is unavailable: the provider rejected OPENAI_API_KEY (HTTP 401)", e, where);
    return msg("ai.unavailable");
  }
  switch (refusalOf(e)) {
    case "held": logFailure("AI credit is held by requests in progress", e, where); return msg("ai.queueFull");
    case "tooBig": logFailure("AI credit does not cover this one request", e, where); return msg("ai.creditShort");
    case "spent": logFailure("AI credit is used up", e, where); return msg("ai.noCredit");
    case "content": logFailure("AI declined the content", e, where); return msg("ai.refused");
  }
  logFailure("AI call failed", e, where);
  if (e instanceof LengthFinishReasonError) return msg("ai.tooLong");
  if (e instanceof ContentFilterFinishReasonError) return msg("ai.refused");
  if (e instanceof OpenAI.APIConnectionError) return msg("ai.unreachable");
  const status = e instanceof OpenAI.APIError ? statusOf(e) : undefined;
  if (status === 429) return msg("ai.busy");
  if (status === 400 || status === 413 || status === 422) return msg("ai.rejected");
  // no access, no such model: nothing the person can change
  if (status === 401 || status === 403 || status === 404) return msg("ai.unavailable");
  return msg(e instanceof OpenAI.APIError && e.status === undefined ? "ai.interrupted" : "ai.failed");
}
