// Reading what a URL points at: a web page as its text, or a file to hand to the same reader as an upload.
import { fetchPublic, type Fetched } from "@/lib/net/public-fetch";
import type { PageText } from "@/lib/db/schema";
import { UserError } from "@/lib/errors";
import { decodeEntities, htmlText, MAX_FILE_BYTES, textPages } from "./text";
import { msg } from "@/lib/i18n/errors";

const refusal = (status: number) =>
  status === 404 || status === 410 ? msg("url.nothing")
    : status === 401 || status === 403 || status === 429 ? msg("url.refused")
    : msg("url.down");

async function fetched(url: string): Promise<Fetched> {
  const r = await fetchPublic(url, { maxBytes: MAX_FILE_BYTES });
  if (r.status < 200 || r.status >= 300) throw new UserError(refusal(r.status));
  return r;
}

function htmlPage(r: Fetched): { title: string; pages: PageText[] } {
  const charset = r.contentType?.match(/charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
  let html: string;
  try { html = new TextDecoder(charset).decode(r.data); } catch { html = new TextDecoder().decode(r.data); }
  const title = decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? r.url).trim();
  return { title, pages: textPages(htmlText(html), r.url) };
}

/** A web page's title and text. Only public addresses are fetched: see fetchPublic. */
export async function fetchUrlPages(url: string): Promise<{ title: string; pages: PageText[] }> {
  return htmlPage(await fetched(url));
}

export type UrlContent =
  | { is: "page"; title: string; pages: PageText[] }
  | { is: "file"; name: string; mime: string | null; data: Uint8Array };

const isHtml = (r: Fetched) =>
  r.contentType ? /^(text\/html|application\/xhtml\+xml)\b/i.test(r.contentType) : /^\s*<(!doctype html|html)\b/i.test(new TextDecoder().decode(r.data.subarray(0, 200)));

/** The name a downloaded file goes by: what the server calls it, else the last part of the address. */
export function downloadName(url: string, disposition: string | null): string {
  const star = disposition?.match(/filename\*=(?:UTF-8'')?([^;]+)/i)?.[1];
  const plain = disposition?.match(/filename="?([^";]+)"?/i)?.[1];
  const last = new URL(url).pathname.split("/").filter(Boolean).pop();
  const decoded = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const name = star ? decoded(star.trim()) : plain?.trim() || (last ? decoded(last) : "");
  return name.replace(/[\\/]/g, "_").slice(0, 200) || "download";
}

/** What a URL points at: a web page, already as text, or a file's bytes for readUpload. */
export async function fetchUrl(url: string): Promise<UrlContent> {
  const r = await fetched(url);
  if (isHtml(r)) return { is: "page", ...htmlPage(r) };
  return { is: "file", name: downloadName(r.url, r.disposition), mime: r.contentType?.split(";")[0].trim() || null, data: r.data };
}
