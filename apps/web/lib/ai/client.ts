import OpenAI from "openai";
import { ContentFilterFinishReasonError, LengthFinishReasonError } from "openai/core/error";
import { zodResponseFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { db } from "@/lib/db";
import { generations } from "@/lib/db/schema";
import { filled } from "@/lib/env";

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

/** What employees read when no call can be made. They cannot fix it, so the cause goes to the server log instead. */
export const AI_UNAVAILABLE = "AI 暂时用不了。这不是你的问题，请稍后再试；如果一直这样，请联系网站管理员。";

export const AI_INTERRUPTED = "和 AI 的连接中途断了，这次没有完成，请再试一次";
const AI_UNREACHABLE = "连不上 AI，这次没有完成，请过一会儿再试";
const AI_BUSY = "现在用 AI 的人太多，这次没有完成，请过一两分钟再试";
const AI_REJECTED = "AI 处理不了这次的内容，可能是太长了，请减少文字或文件后再试";
const AI_TOO_LONG = "内容太多，AI 一次写不完，请减少内容后再试";
export const AI_REFUSED = "AI 拒绝了这次请求，请换个说法或换份内容再试";
const AI_FAILED = "AI 出了点问题，这次没有完成，请再试一次；如果一直这样，请联系网站管理员";

/** A failed call whose message is already what the person should read; describeAiError returns it as it is. */
export class AiFailure extends Error {}

class AiNotConfigured extends Error {
  constructor() { super("OPENAI_API_KEY is not set"); }
}

let reported = false;
/** True when calls can be made (an API key is configured, or mock mode is on). When not, says why in the server log once. */
export function aiAvailable() {
  const available = MOCK || !!process.env.OPENAI_API_KEY;
  if (!available && !reported) {
    reported = true;
    console.error("[webdeck] AI is unavailable: OPENAI_API_KEY is not set");
  }
  return available;
}

let _client: OpenAI | null = null;
export function openai() {
  if (!process.env.OPENAI_API_KEY) throw new AiNotConfigured();
  if (!_client) _client = new OpenAI({ baseURL: BASE_URL, apiKey: process.env.OPENAI_API_KEY, timeout: 10 * 60_000, maxRetries: 2 });
  return _client;
}

const usageOf = (u?: OpenAI.CompletionUsage | null): Usage | null => (u ? { input_tokens: u.prompt_tokens, output_tokens: u.completion_tokens } : null);

/** One request whose answer must match `schema`. Throws when the model refuses or returns something the schema rejects. */
export async function structured<S extends z.ZodType>(schema: S, opts: { name: string; system: string; user: string; maxTokens: number; signal?: AbortSignal }): Promise<{ parsed: z.infer<S>; usage: Usage | null }> {
  const r = await openai().chat.completions.parse({
    model: MODEL, max_tokens: maxTokens(opts.maxTokens),
    response_format: zodResponseFormat(schema, opts.name),
    messages: [{ role: "system", content: opts.system }, { role: "user", content: opts.user }],
  }, { signal: opts.signal });
  const message = r.choices[0]?.message;
  if (message?.refusal) throw new AiFailure(AI_REFUSED);
  if (!message?.parsed) throw new Error("the answer has no parsed content");
  return { parsed: message.parsed as z.infer<S>, usage: usageOf(r.usage) };
}

export type StreamEnd = { stop: "complete" | "truncated" | "refused"; usage: Usage | null };

/** Streams the reply's text, then how it ended. */
export async function* streamText(opts: { system: string; messages: { role: "user" | "assistant"; content: string }[]; maxTokens: number; signal?: AbortSignal }): AsyncGenerator<string | StreamEnd> {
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
  const r = await openai().chat.completions.create({
    model: VISION_MODEL, max_tokens: maxTokens(opts.maxTokens),
    messages: [
      { role: "system", content: opts.system },
      { role: "user", content: [
        { type: "image_url", image_url: { url: `data:${opts.mime};base64,${Buffer.from(opts.data).toString("base64")}` } },
        { type: "text", text: opts.text },
      ] },
    ],
  }, { signal: opts.signal, maxRetries: 1 });
  return { text: r.choices[0]?.message?.content ?? "", usage: usageOf(r.usage) };
}

export async function logRun(row: { orgId: string; deckId?: string | null; userId?: string | null; kind: typeof generations.$inferInsert.kind; input: Record<string, unknown>; model?: string; usage?: Usage | null; durationMs: number; status: "ok" | "failed"; error?: string }) {
  try {
    await db.insert(generations).values({
      orgId: row.orgId, deckId: row.deckId ?? null, userId: row.userId ?? null, kind: row.kind, input: row.input, model: row.model ?? (MOCK ? "mock" : MODEL),
      inputTokens: row.usage?.input_tokens ?? null, outputTokens: row.usage?.output_tokens ?? null, durationMs: row.durationMs, status: row.status, error: row.error?.slice(0, 1000),
    });
  } catch (e) { console.error("[webdeck] logRun", e); }
}

/** True when a structured call stopped at its token limit before the answer was complete. */
export const hitLengthLimit = (e: unknown) => e instanceof LengthFinishReasonError;

/** The host calls go to; only the host, since an address can carry credentials. Names the provider when an error does not. */
const API_HOST = URL.canParse(BASE_URL) ? new URL(BASE_URL).host : undefined;

/** A provider's error code or type, unless it wrote a sentence there. */
const errorCode = (v: unknown) => (typeof v === "number" || (typeof v === "string" && /^[\w.-]{1,60}$/.test(v)) ? v : undefined);

/**
 * What the server log gets about a failed call: who failed and how. Never the provider's message, whatever the status:
 * it can quote the key (also in an error sent while streaming, or passed on by a gateway as a 5xx) or what was sent.
 */
function failureFields(e: unknown, at: Record<string, unknown>): string {
  const fields: Record<string, unknown> = { model: MODEL, ...at, error: (e as Error)?.constructor?.name ?? typeof e };
  if (e instanceof OpenAI.APIError) {
    const raw = e.error as { metadata?: { provider_name?: unknown } } | undefined;
    Object.assign(fields, {
      // "stream": the provider answered 200 and reported the error while it was writing
      http: e.status ?? (e instanceof OpenAI.APIConnectionError ? "none" : "stream"), code: errorCode(e.code), type: errorCode(e.type),
      provider: raw?.metadata?.provider_name ?? API_HOST, requestId: e.requestID ?? undefined,
    });
  } else {
    // not the message: a database or parse error quotes the data it failed on
    fields.stack = (e as Error)?.stack?.split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 4).map((l) => l.trim());
  }
  const cause = (e as Error)?.cause as { code?: unknown } | undefined;
  if (typeof cause?.code === "string") fields.cause = cause.code;
  return JSON.stringify(fields);
}

/**
 * What the person reads when a call failed: what happened and what to do, never the provider's own words. The server
 * log gets failureFields with `at`, where the call was made. The same sentences stand beside the chat's retry button,
 * after "翻译失败：", under a file in the knowledge base and in what the connector reports, so they name no button.
 */
export function describeAiError(e: unknown, at: Record<string, unknown> = {}): string {
  if (e instanceof AiFailure) return e.message;
  if (e instanceof AiNotConfigured) {
    console.error("[webdeck] AI is unavailable:", e.message);
    return AI_UNAVAILABLE;
  }
  if (e instanceof OpenAI.AuthenticationError) {
    console.error(`[webdeck] AI is unavailable: the provider rejected OPENAI_API_KEY (HTTP ${e.status})`, failureFields(e, at));
    return AI_UNAVAILABLE;
  }
  const api = e instanceof OpenAI.APIError ? e : null;
  // an error sent while streaming has no HTTP status; its code is one with some providers (OpenRouter)
  const status = api ? api.status ?? (Number(api.code) || undefined) : undefined;
  console.error("[webdeck] AI call failed", failureFields(e, at));
  if (e instanceof LengthFinishReasonError) return AI_TOO_LONG;
  if (e instanceof ContentFilterFinishReasonError) return AI_REFUSED;
  if (e instanceof OpenAI.APIConnectionError) return AI_UNREACHABLE;
  if (status === 429) return AI_BUSY;
  if (status === 400 || status === 413 || status === 422) return AI_REJECTED;
  // no credit, no access, no such model: nothing the person can change
  if (status === 401 || status === 402 || status === 403 || status === 404) return AI_UNAVAILABLE;
  return api && api.status === undefined ? AI_INTERRUPTED : AI_FAILED;
}
