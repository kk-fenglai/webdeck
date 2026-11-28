import { NextRequest, NextResponse } from "next/server";
import { membershipForToken } from "@/lib/api-auth";
import { keepUpload, reading, UploadRefused } from "@/lib/connector/generation";
import { CALLS_PER_MINUTE, rateLimit } from "@/lib/connector/limits";
import { MAX_FILE_BYTES } from "@/lib/extract/text";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const perMinute = rateLimit(CALLS_PER_MINUTE, 60_000);
/** A stalled upload holds the reading queue no longer than this. */
const RECEIVE_MS = 60_000;
/** Room for the multipart envelope around a file of the largest size. */
const ENVELOPE = 1024 * 1024;

const refuse = (status: number, error: string, headers?: Record<string, string>) => NextResponse.json({ error }, { status, headers });

/**
 * Uploads one file for a later generate_page, authorised by the same access token as the connector:
 *   curl -F "file=@report.pdf" -H "Authorization: Bearer <token>" <site>/api/mcp/files
 * The file is read at once, the way the site reads an upload, and the answer is its file_id or why it could not be read.
 */
export async function POST(req: NextRequest) {
  const m = await membershipForToken(req.headers.get("authorization"));
  if (!m) return refuse(401, "A valid WebDeck access token is required. Create one in WebDeck under Settings.", { "www-authenticate": "Bearer" });
  if (!perMinute(m.tokenId).ok) return refuse(429, `Too many uploads: at most ${CALLS_PER_MINUTE} a minute. Wait a moment.`);
  if (Number(req.headers.get("content-length")) > MAX_FILE_BYTES + ENVELOPE) return refuse(413, "The file is over 50 MB.");
  try {
    // the body is taken off the socket inside the queue, so uploads sent together are not all in memory at once
    return NextResponse.json(await reading(async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const slow = new Promise<"slow">((r) => { timer = setTimeout(r, RECEIVE_MS, "slow"); });
      const form = await Promise.race([req.formData().catch(() => null), slow]).finally(() => clearTimeout(timer));
      if (form === "slow") throw new UploadRefused(408, "The upload took too long to arrive.");
      const f = form?.get("file");
      if (!(f instanceof File)) throw new UploadRefused(400, 'Send the file as multipart form data in a field named "file".');
      return keepUpload(m, f);
    }));
  } catch (e) {
    if (e instanceof UploadRefused) return refuse(e.status, e.message);
    console.error("[webdeck] connector upload", e);
    return refuse(500, "WebDeck could not keep this file because of an internal error.");
  }
}
