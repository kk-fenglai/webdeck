import type OpenAI from "openai";
import type { Aspect } from "@/lib/pages/slots";
import { IMAGE_MODEL, MOCK, openai } from "./client";

export type GeneratedImage = { data: Uint8Array; mime: string };

// 1x1 grey PNG.
const MOCK_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGM4AQAAygDJmcpdfgAAAABJRU5ErkJggg==";

// OpenRouter's chat completions extensions for image output; the OpenAI SDK types know neither.
type ImageMessage = { images?: { image_url?: { url?: string } }[] };

/** Draws one picture with IMAGE_MODEL. Throws when the model returns no image. */
export async function generateImage(prompt: string, aspect: Aspect, signal: AbortSignal): Promise<GeneratedImage> {
  if (MOCK) return { data: new Uint8Array(Buffer.from(MOCK_PNG, "base64")), mime: "image/png" };
  const body = { model: IMAGE_MODEL, messages: [{ role: "user", content: prompt }], modalities: ["image", "text"], image_config: { aspect_ratio: aspect } };
  const r = await openai().chat.completions.create(body as unknown as OpenAI.ChatCompletionCreateParamsNonStreaming, { signal, maxRetries: 1 });
  const url = (r.choices[0]?.message as ImageMessage | undefined)?.images?.find((i) => i.image_url?.url)?.image_url!.url;
  if (!url) throw new Error("图片模型没有返回图片");
  return readImageUrl(url, signal);
}

// The docs allow either a base64 data URL or a plain URL to the generated image.
async function readImageUrl(url: string, signal: AbortSignal): Promise<GeneratedImage> {
  const data = /^data:(image\/[\w.+-]+);base64,([\s\S]*)$/.exec(url);
  if (data) return { data: new Uint8Array(Buffer.from(data[2], "base64")), mime: data[1] };
  if (!/^https:\/\//.test(url)) throw new Error("图片模型返回了无法识别的图片地址");
  const res = await fetch(url, { signal });
  const mime = res.headers.get("content-type")?.split(";")[0].trim() ?? "";
  if (!res.ok || !mime.startsWith("image/")) throw new Error(`下载生成的图片失败（${res.status}）`);
  return { data: new Uint8Array(await res.arrayBuffer()), mime };
}
