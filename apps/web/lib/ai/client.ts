import OpenAI from "openai";
import { LengthFinishReasonError } from "openai/core/error";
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
  if (message?.refusal) throw new Error("模型拒绝了该请求：" + message.refusal);
  if (!message?.parsed) throw new Error("模型输出无法解析");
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

/** Human-readable error for the UI; typed SDK classes, most specific first. */
export function describeAiError(e: unknown): string {
  if (e instanceof AiNotConfigured || e instanceof OpenAI.AuthenticationError) {
    // not e.message of a rejected key: providers quote part of the key in it
    console.error("[webdeck] AI is unavailable:", e instanceof AiNotConfigured ? e.message : `the provider rejected OPENAI_API_KEY (HTTP ${e.status})`);
    return AI_UNAVAILABLE;
  }
  if (e instanceof OpenAI.RateLimitError) return "AI 接口触发限流，请稍后再试";
  if (e instanceof OpenAI.BadRequestError) return `请求被拒绝：${e.message}`;
  if (e instanceof OpenAI.APIConnectionError) return "连接 AI 接口失败";
  if (e instanceof OpenAI.APIError) return e.status === 402 ? "AI 接口余额不足，请到服务商处充值" : `AI 接口错误 ${e.status}：${e.message}`;
  return (e as Error)?.message ?? String(e);
}
