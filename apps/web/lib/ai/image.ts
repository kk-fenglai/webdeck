import type OpenAI from "openai";
import { readImageUrl } from "@/lib/pages/image-bytes";
import type { Aspect } from "@/lib/pages/slots";
import { AiFailure, answered, IMAGE_MODEL, MOCK, openai, usageOf, type Usage } from "./client";
import { msg } from "@/lib/i18n/errors";

export type GeneratedImage = { data: Uint8Array; mime: string; usage: Usage | null };

// 1x1 grey PNG.
const MOCK_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGM4AQAAygDJmcpdfgAAAABJRU5ErkJggg==";

// OpenRouter's chat completions extensions for image output; the OpenAI SDK types know neither.
type ImageMessage = { images?: { image_url?: { url?: string } }[] };

/**
 * Draws one picture with IMAGE_MODEL. Throws when the model returns no image or one that is not a raster type.
 * No retries and a 2-minute cap, so one turn neither pays twice for a picture nor outlives the 300 s function limit.
 */
export async function generateImage(prompt: string, aspect: Aspect, signal: AbortSignal): Promise<GeneratedImage> {
  if (MOCK) return { data: new Uint8Array(Buffer.from(MOCK_PNG, "base64")), mime: "image/png", usage: null };
  const body = { model: IMAGE_MODEL, messages: [{ role: "user", content: prompt }], modalities: ["image", "text"], image_config: { aspect_ratio: aspect } };
  const r = answered(await openai().chat.completions.create(body as unknown as OpenAI.ChatCompletionCreateParamsNonStreaming, { signal, maxRetries: 0, timeout: 120_000 }));
  const url = (r.choices[0]?.message as ImageMessage | undefined)?.images?.find((i) => i.image_url?.url)?.image_url!.url;
  if (!url) throw new AiFailure(msg("image.none"));
  return { ...await readImageUrl(url), usage: usageOf(r.usage) };
}
