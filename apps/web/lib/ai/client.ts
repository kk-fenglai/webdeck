import OpenAI from "openai";
import { ContentFilterFinishReasonError, LengthFinishReasonError } from "openai/core/error";
import { and, desc, eq, gte, or } from "drizzle-orm";
import { zodResponseFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { db } from "@/lib/db";
import { generations, orgs } from "@/lib/db/schema";
import { filled } from "@/lib/env";
import { logFailure, UserError, withCode, type At } from "@/lib/errors";
import { msg, SITE_PROBLEM, type AiState, type Message } from "@/lib/i18n/errors";

/**
 * Every call goes to one OpenAI-compatible endpoint: OpenRouter by default, so any model it lists (Gemini, Claude, DeepSeek…)
 * is a matter of OPENAI_MODEL. Point OPENAI_BASE_URL elsewhere to use another compatible provider.
 */
const BASE_URL = filled(process.env.OPENAI_BASE_URL) ?? "https://openrouter.ai/api/v1";
export const MODEL = filled(process.env.OPENAI_MODEL) ?? "anthropic/claude-sonnet-5.6";
/** The model that is sent pictures; it must accept image input. */
export const VISION_MODEL = filled(process.env.OPENAI_VISION_MODEL) ?? MODEL;
/** The model that draws page images; it must output images through chat completions. */
export const IMAGE_MODEL = filled(process.env.OPENAI_IMAGE_MODEL) ?? "google/gemini-nano-banana-3";
export const MOCK = process.env.WEBDECK_AI_MOCK === "1";

/**
 * `input_tokens` is all that was sent, with what the provider read from its cache or stored in it. `cost_micros` is what the
 * provider says the call cost, in millionths of a US dollar; absent when it does not say (OpenRouter does).
 */
export type Usage = { input_tokens: number; output_tokens: number; cache_read_tokens?: number; cache_write_tokens?: number; cost_micros?: number };

/** What several calls used together. */
export function addUsage(a: Usage | null, b: Usage | null): Usage | null {
  if (!a || !b) return a ?? b;
  const sum = (x?: number, y?: number) => (x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0));
  return {
    input_tokens: a.input_tokens + b.input_tokens, output_tokens: a.output_tokens + b.output_tokens,
    cache_read_tokens: sum(a.cache_read_tokens, b.cache_read_tokens), cache_write_tokens: sum(a.cache_write_tokens, b.cache_write_tokens),
    cost_micros: sum(a.cost_micros, b.cost_micros),
  };
}

/** The output tokens to ask for: what the call wants, within OPENAI_MAX_TOKENS when the provider caps one reply. */
export function maxTokens(wanted: number) {
  return Math.min(wanted, Number(process.env.OPENAI_MAX_TOKENS) || wanted);
}

/** A failed call whose reason for the person is already known; describeAiError returns it as it is. */
export class AiFailure extends UserError {}

class AiNotConfigured extends Error {
  constructor() { super("OPENAI_API_KEY is not set"); }
}

let reported = false;
/** Whether there is a key to call with, or mock mode is on; says so in the server log once when not. What people are told goes by aiState. */
export function aiConfigured() {
  const available = MOCK || !!process.env.OPENAI_API_KEY;
  if (!available && !reported) {
    reported = true;
    logFailure("AI is unavailable: OPENAI_API_KEY is not set");
  }
  return available;
}

/** How long a refusal counts while nobody tries again: long enough not to vanish between two tries, short enough not to outlast the repair for long. */
const DOWN_MS = 30 * 60_000;
/** A page does not wait longer than this to say that the AI is down. */
const STATE_WAIT_MS = 1000;

/**
 * Whether the AI can be used, for everyone on this site: it has one key. The run log says it, so every server knows and
 * nothing is asked of the provider: the last call to MODEL that worked or was refused for the site's own reason decides.
 * Only that is read, nothing of whose call it was. The pictures' models are left out; they can fail alone.
 * "down" is a guess about the next call, so it must not stop anyone from trying: that is how the site learns that it works again.
 */
export async function aiState(): Promise<AiState> {
  if (!aiConfigured()) return "unconfigured";
  if (MOCK) return "ok";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(withCode(new Error("too slow"), "too slow")), STATE_WAIT_MS); });
  try {
    // one company at a time, which the index on company and time answers; the table has no index on time alone
    const last = db.select({ status: generations.status, at: generations.createdAt }).from(generations)
      .where(and(eq(generations.orgId, orgs.id), gte(generations.createdAt, new Date(Date.now() - DOWN_MS)), eq(generations.model, MODEL),
        or(eq(generations.status, "ok"), eq(generations.error, SITE_PROBLEM))))
      .orderBy(desc(generations.createdAt)).limit(1).as("last");
    const [run] = await Promise.race([db.select({ status: last.status }).from(orgs).crossJoinLateral(last).orderBy(desc(last.at)).limit(1), late]);
    return run?.status === "failed" ? "down" : "ok";
  } catch (e) {
    logFailure("AI state", e);
    return "ok";
  } finally {
    clearTimeout(timer);
  }
}

let _client: OpenAI | null = null;
export function openai() {
  if (!process.env.OPENAI_API_KEY) throw new AiNotConfigured();
  if (!_client) _client = new OpenAI({ baseURL: BASE_URL, apiKey: process.env.OPENAI_API_KEY, timeout: 10 * 60_000, maxRetries: 2 });
  return _client;
}

/** OpenRouter's additions to the usage (docs/use-cases/usage-accounting); `cost` is in US dollars. */
type Billed = { cost?: number | null; prompt_tokens_details?: { cached_tokens?: number | null; cache_write_tokens?: number | null } | null };
export function usageOf(u?: OpenAI.CompletionUsage | null): Usage | null {
  if (!u) return null;
  const { cost, prompt_tokens_details: input } = u as Billed;
  return {
    input_tokens: u.prompt_tokens, output_tokens: u.completion_tokens,
    cache_read_tokens: input?.cached_tokens ?? undefined, cache_write_tokens: input?.cache_write_tokens ?? undefined,
    cost_micros: typeof cost === "number" ? Math.round(cost * 1_000_000) : undefined,
  };
}

/** A message whose first part comes again in the next calls of the same `session`, word for word. */
export type Repeated = { again: string; rest: string; session: string };

/**
 * Asks Claude to keep the system prompt and `again` for five minutes, renewed by every use: storing costs a quarter more than
 * sending, reading a twentieth of it. `session_id` keeps a session's calls at one provider, since each has a cache of its own.
 * Both are OpenRouter's (docs/guides/best-practices/prompt-caching); elsewhere the message goes as one text.
 */
function userMessage(user: string | Repeated) {
  if (typeof user === "string") return { content: user };
  if (API_HOST !== "openrouter.ai" || !MODEL.startsWith("anthropic/")) return { content: user.again + user.rest };
  const again = { type: "text" as const, text: user.again, cache_control: { type: "ephemeral" } };
  return { content: [again, { type: "text" as const, text: user.rest }], session: { session_id: user.session } };
}

/** OpenRouter can answer 200 with an error in place of the answer, or beside a part of it; the SDK takes that for an answer. */
export function answered(r: OpenAI.ChatCompletion): OpenAI.ChatCompletion {
  const { error, choices } = r as { error?: object; choices?: { error?: object }[] };
  const refused = error ?? choices?.[0]?.error;
  if (refused) throw new OpenAI.APIError(undefined, refused, undefined, undefined);
  return r;
}

/** One request whose answer must match `schema`. Throws when the model refuses or returns something the schema rejects, and the signal's own reason once it fired. */
export async function structured<S extends z.ZodType>(schema: S, opts: { name: string; system: string; user: string | Repeated; maxTokens: number; signal: AbortSignal }): Promise<{ parsed: z.infer<S>; usage: Usage | null }> {
  const { content, session } = userMessage(opts.user);
  const r = answered(await openai().chat.completions.create({
    model: MODEL, max_tokens: maxTokens(opts.maxTokens), ...session,
    response_format: zodResponseFormat(schema, opts.name),
    messages: [{ role: "system", content: opts.system }, { role: "user", content }],
  }, { signal: opts.signal }).catch((e) => { throw opts.signal.aborted ? opts.signal.reason : e; }));
  const { message, finish_reason: finish } = r.choices[0] ?? {};
  if (finish === "length") throw Object.assign(new LengthFinishReasonError(), { usage: usageOf(r.usage) });
  if (finish === "content_filter") throw new ContentFilterFinishReasonError();
  if (message?.refusal) throw new AiFailure(msg("ai.refused"));
  if (!message?.content) throw new Error("the answer has no content");
  return { parsed: schema.parse(JSON.parse(message.content)), usage: usageOf(r.usage) };
}

export type StreamEnd = { stop: "complete" | "truncated" | "refused"; usage: Usage | null };

/** Streams the reply's text, then how it ended. */
export async function* streamText(opts: { system: string; messages: { role: "user" | "assistant"; content: string }[]; maxTokens: number; signal: AbortSignal }): AsyncGenerator<string | StreamEnd> {
  const stream = await openai().chat.completions.create({
    model: MODEL, max_tokens: maxTokens(opts.maxTokens), stream: true, stream_options: { include_usage: true },
    messages: [{ role: "system", content: opts.system }, ...opts.messages],
  }, { signal: opts.signal });
  let finish: string | null = null;
  let usage: Usage | null = null;
  for await (const chunk of stream) {
    const choice = chunk.choices[0];
    if (choice?.delta?.content) yield choice.delta.content;
    if (choice?.finish_reason) finish = choice.finish_reason;
    if (chunk.usage) usage = usageOf(chunk.usage);
  }
  yield { stop: finish === "content_filter" ? "refused" : finish === "length" ? "truncated" : "complete", usage };
}

/** Sends one picture with a prompt to VISION_MODEL and returns its text answer. */
export async function describeImage(opts: { system: string; text: string; mime: string; data: Uint8Array; maxTokens: number; signal: AbortSignal }): Promise<{ text: string; usage: Usage | null }> {
  const r = answered(await openai().chat.completions.create({
    model: VISION_MODEL, max_tokens: maxTokens(opts.maxTokens),
    messages: [
      { role: "system", content: opts.system },
      { role: "user", content: [
        { type: "image_url", image_url: { url: `data:${opts.mime};base64,${Buffer.from(opts.data).toString("base64")}` } },
        { type: "text", text: opts.text },
      ] },
    ],
  }, { signal: opts.signal, maxRetries: 1 }));
  return { text: r.choices[0]?.message?.content ?? "", usage: usageOf(r.usage) };
}

/** Records a run. `model` is null when no model was asked: a run that is "ok" with a model says that the AI works (aiState). */
export async function logRun(row: { orgId: string; deckId?: string | null; userId?: string | null; kind: typeof generations.$inferInsert.kind; input: Record<string, unknown>; model?: string | null; usage?: Usage | null; durationMs: number; status: "ok" | "failed"; error?: Message }) {
  try {
    await db.insert(generations).values({
      orgId: row.orgId, deckId: row.deckId ?? null, userId: row.userId ?? null, kind: row.kind, input: row.input, model: row.model === undefined ? (MOCK ? "mock" : MODEL) : row.model,
      inputTokens: row.usage?.input_tokens ?? null, outputTokens: row.usage?.output_tokens ?? null,
      cacheReadTokens: row.usage?.cache_read_tokens, cacheWriteTokens: row.usage?.cache_write_tokens, costMicros: row.usage?.cost_micros, durationMs: row.durationMs, status: row.status, error: row.error,
    });
  } catch (e) { logFailure("logRun", e, { kind: row.kind, deck: row.deckId ?? undefined }); }
}

/** What a call used that was answered and still failed; undefined when it was not answered. */
export const usageOfFailed = (e: unknown): Usage | null | undefined => (e instanceof LengthFinishReasonError ? (e as { usage?: Usage | null }).usage ?? null : undefined);

/** True when a structured call stopped at its token limit before the answer was complete. */
export const hitLengthLimit = (e: unknown) => e instanceof LengthFinishReasonError;

/** The host calls go to; only the host, since an address can carry credentials. Names the provider when an error does not. */
const API_HOST = URL.canParse(BASE_URL) ? new URL(BASE_URL).host : undefined;

/** A 403 names one of these when a budget is used up; without one it does not say whose fault it is. */
const USED_UP: unknown[] = ["openrouter_guardrail_budget", "openrouter_workspace_budget", "openrouter_key_limit"];

/**
 * Why a call was refused, as OpenRouter documents it (docs/api/reference/errors-and-debugging and limits):
 * - "site": no credit, a refused key or no such model. Nothing the person can change, and it is so for everyone.
 * - "held": requests in progress hold the credit, which comes back when they end.
 * - "content": what was sent or written was declined.
 * - "unclear": a missing permission and a guardrail's block of this one request read the same, so nobody else is told of it.
 */
function refusalOf(status: number | undefined, api: InstanceType<typeof OpenAI.APIError>): "site" | "held" | "content" | "unclear" | null {
  const { reason, limit_source: limit, error_type: type, reasons, flagged_input: flagged, patterns } = (api.error as { metadata?: Record<string, unknown> | null } | undefined)?.metadata ?? {};
  if (status === 402) {
    // more than is left at all, unlike what is only held
    if (reason === "weight_exceeds_budget") return "site";
    return limit === "openrouter_in_flight_budget" || api.headers?.get("retry-after") ? "held" : "site";
  }
  if (status === 403) {
    if (type === "content_policy_violation" || type === "refusal" || reasons || flagged || patterns) return "content";
    return USED_UP.includes(limit) ? "site" : "unclear";
  }
  if (status === 404) return type === "image_not_found" ? "unclear" : "site";
  return status === 401 ? "site" : null;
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
    return SITE_PROBLEM;
  }
  const api = e instanceof OpenAI.APIError ? e : null;
  const provider = (api?.error as { metadata?: { provider_name?: unknown } } | undefined)?.metadata?.provider_name;
  const where: At = { model: MODEL, ...at, ...(api && {
    // "stream": the provider answered 200 and reported the error while it was writing
    http: api.status ?? (api instanceof OpenAI.APIConnectionError ? "none" : "stream"),
    provider: typeof provider === "string" ? provider.replace(/\s+/g, "-") : API_HOST, requestId: api.requestID ?? undefined,
  }) };
  if (e instanceof OpenAI.AuthenticationError) {
    logFailure("AI is unavailable: the provider rejected OPENAI_API_KEY (HTTP 401)", e, where);
    return SITE_PROBLEM;
  }
  // an error sent while streaming has no HTTP status; its code is one with some providers (OpenRouter)
  const status = api ? api.status ?? (Number(api.code) || undefined) : undefined;
  logFailure("AI call failed", e, where);
  if (e instanceof Error && e.name === "TimeoutError") return msg("ai.slow");
  if (e instanceof LengthFinishReasonError) return msg("ai.tooLong");
  if (e instanceof ContentFilterFinishReasonError) return msg("ai.refused");
  if (e instanceof OpenAI.APIConnectionError) return msg("ai.unreachable");
  const refusal = api && refusalOf(status, api);
  if (refusal === "site") return SITE_PROBLEM;
  if (refusal === "content") return msg("ai.refused");
  if (refusal === "unclear") return msg("ai.notAllowed");
  if (refusal === "held" || status === 429) return msg("ai.busy");
  if (status === 400 || status === 413 || status === 422) return msg("ai.rejected");
  return msg(api && api.status === undefined ? "ai.interrupted" : "ai.failed");
}
