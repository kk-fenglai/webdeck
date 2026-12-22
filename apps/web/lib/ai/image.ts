import type OpenAI from "openai";
import { readImageUrl } from "@/lib/pages/image-bytes";
import type { Aspect } from "@/lib/pages/slots";
import { AiFailure, complete, IMAGE_MODEL, MOCK } from "./client";
import { msg } from "@/lib/i18n/errors";

export type GeneratedImage = { data: Uint8Array; mime: string };

// 1x1 grey PNG.
const MOCK_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGM4AQAAygDJmcpdfgAAAABJRU5ErkJggg==";

// OpenRouter's chat completions extensions for image output; the OpenAI SDK types know neither.
type ImageMessage = { images?: { image_url?: { url?: string } }[] };

/** How long a picture may wait for credit held by other requests: the page around it is written and waits for it. */
const QUEUE_MS = 30_000;

/**
 * Draws one picture with IMAGE_MODEL. Throws when the model returns no image or one that is not a raster type.
 * No retries of a request that reached the model and a 2-minute cap, so one turn neither pays twice for a picture nor outlives the 300 s function limit.
 */
export async function generateImage(prompt: string, aspect: Aspect, signal: AbortSignal): Promise<GeneratedImage> {
  if (MOCK) return { data: new Uint8Array(Buffer.from(MOCK_PNG, "base64")), mime: "image/png" };
  const body = { model: IMAGE_MODEL, messages: [{ role: "user", content: prompt }], modalities: ["image", "text"], image_config: { aspect_ratio: aspect } };
  const r = await complete(body as unknown as OpenAI.ChatCompletionCreateParamsNonStreaming, { signal, maxRetries: 0, timeout: 120_000, retryUntil: Date.now() + QUEUE_MS, at: { stage: "image", model: IMAGE_MODEL } });
  const url = (r.choices[0]?.message as ImageMessage | undefined)?.images?.find((i) => i.image_url?.url)?.image_url!.url;
  if (!url) throw new AiFailure(msg("image.none"));
  return readImageUrl(url);
}
