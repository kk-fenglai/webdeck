import Anthropic from "@anthropic-ai/sdk";
import { db } from "@/lib/db";
import { generations } from "@/lib/db/schema";

/**
 * DeepSeek serves the Anthropic Messages API at its own address, so the same SDK talks to it. With DEEPSEEK_API_KEY
 * set, every call goes to DeepSeek; without it, to Claude (ANTHROPIC_API_KEY).
 */
const DEEPSEEK = process.env.DEEPSEEK_API_KEY
  ? { apiKey: process.env.DEEPSEEK_API_KEY, baseURL: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/anthropic" }
  : null;
const PROVIDER = DEEPSEEK ? { name: "DeepSeek", key: "DEEPSEEK_API_KEY" } : { name: "Claude", key: "ANTHROPIC_API_KEY" };
export const MODEL = DEEPSEEK ? process.env.DEEPSEEK_MODEL ?? "deepseek-chat" : process.env.CLAUDE_MODEL ?? "claude-opus-5-5";
/** The model that is sent pictures. On DeepSeek's Anthropic endpoint only deepseek-flash reads them; the others answer about the text "[Unsupported Image]". */
export const VISION_MODEL = DEEPSEEK ? process.env.DEEPSEEK_VISION_MODEL ?? "deepseek-flash" : MODEL;
export const MOCK = process.env.WEBDECK_AI_MOCK === "1";

/** The output tokens to ask for: what the call wants, within what the provider's model allows in one reply. */
export function maxTokens(wanted: number) {
  return DEEPSEEK ? Math.min(wanted, Number(process.env.DEEPSEEK_MAX_TOKENS) || 8192) : wanted;
}

/** True when calls can be made (an API key / auth token / profile is configured, or mock mode is on). */
export function aiAvailable() {
  return MOCK || !!(DEEPSEEK || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE);
}

let _client: Anthropic | null = null;
export function anthropic() {
  if (!_client) _client = new Anthropic({ timeout: 10 * 60_000, maxRetries: 2, ...DEEPSEEK });
  return _client;
}

export async function logRun(row: { orgId: string; deckId?: string | null; userId?: string | null; kind: "generate" | "revise" | "translate" | "extract" | "shortlist" | "report"; input: Record<string, unknown>; model?: string; usage?: { input_tokens: number; output_tokens: number } | null; durationMs: number; status: "ok" | "failed"; error?: string }) {
  try {
    await db.insert(generations).values({
      orgId: row.orgId, deckId: row.deckId ?? null, userId: row.userId ?? null, kind: row.kind, input: row.input, model: row.model ?? (MOCK ? "mock" : MODEL),
      inputTokens: row.usage?.input_tokens ?? null, outputTokens: row.usage?.output_tokens ?? null, durationMs: row.durationMs, status: row.status, error: row.error?.slice(0, 1000),
    });
  } catch (e) { console.error("[webdeck] logRun", e); }
}

/** Human-readable error for the UI; typed SDK classes, most specific first. */
export function describeAiError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return `${PROVIDER.name} API 密钥无效或未配置（${PROVIDER.key}）`;
  if (e instanceof Anthropic.RateLimitError) return `${PROVIDER.name} API 触发限流，请稍后再试`;
  if (e instanceof Anthropic.BadRequestError) return `请求被拒绝：${e.message}`;
  if (e instanceof Anthropic.APIConnectionError) return `连接 ${PROVIDER.name} API 失败`;
  if (e instanceof Anthropic.APIError) return `${PROVIDER.name} API 错误 ${e.status}：${e.message}`;
  return (e as Error)?.message ?? String(e);
}
