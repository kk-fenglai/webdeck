import { NextRequest, NextResponse } from "next/server";
import { membershipForToken } from "@/lib/api-auth";
import { keepUpload, reading, UploadRefused, type Caller } from "@/lib/connector/generation";
import { CALLS_PER_MINUTE, rateLimit } from "@/lib/connector/limits";
import { BATCH_MINUTES, senderOf, UPLOAD_HEADER } from "@/lib/connect/files";
import { countConnect } from "@/lib/password-tries";
import { CommitUnknown, logFailure } from "@/lib/errors";
import { MAX_FILE_BYTES } from "@/lib/extract/text";
import { refuseUpload, type UploadRequest } from "@/lib/upload-ticket";
import { beginBy, RECEIVE_MS } from "@/lib/extract/read-limits";
import { NotBegun, type Begin } from "@/lib/extract/turn";
import { dropUpload, startUpload, takeUpload } from "@/lib/uploads";
import { sentence } from "@/lib/i18n/errors";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // what a file may take is in lib/extract/read-limits.ts

const perMinute = rateLimit(CALLS_PER_MINUTE, 60_000);
/** Room for the multipart envelope around a file of the largest size. */
const ENVELOPE = 1024 * 1024;

const refuse = (status: number, error: string, headers?: Record<string, string>) => NextResponse.json({ error }, { status, headers });

/**
 * Uploads one file for a later generate_page, authorised by the same access token as the connector. Small files are sent here:
 *   curl -F "file=@report.pdf" -H "Authorization: Bearer <token>" <site>/api/mcp/files
 * An app that somebody signed in to has no token: add_files gives it the same commands with a note for one batch of files instead.
 * Hosts cap request bodies (4.5 MB on Vercel), so a bigger file goes straight to storage: POST {name, size, type} for an
 * upload_url, PUT the file there, then POST {key}. Either way the file is read at once, the way the site reads an upload,
 * and the answer is its file_id or why it could not be read.
 */
export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  const m: Caller | null = await membershipForToken(req.headers.get("authorization")) ?? await senderOf(req.headers);
  if (!m && req.headers.has(UPLOAD_HEADER)) return refuse(401, `This upload is no longer open: it lasts ${BATCH_MINUTES} minutes, and ends with the connection. Call add_files again for a new one.`);
  if (!m) return refuse(401, "A valid Allpage access token is required. Create one in Allpage under Settings.", { "www-authenticate": "Bearer" });
  if (!perMinute(m.user.id).ok) return refuse(429, `Too many uploads: at most ${CALLS_PER_MINUTE} a minute. Wait a moment.`);
  if (m.batch && await countConnect("files", m.batch.id)) return refuse(429, "Too many tries for this upload. Call add_files again for a new one.");
  if (Number(req.headers.get("content-length")) > MAX_FILE_BYTES + ENVELOPE) return refuse(413, "The file is over 50 MB.");
  if (req.headers.get("content-type")?.startsWith("application/json")) return throughStorage(m, await req.json().catch(() => ({})), beginBy(startedAt, "stored"));
  try {
    // the body is taken off the socket inside the queue, so uploads sent together are not all in memory at once
    return NextResponse.json(await reading(async (begin) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const slow = new Promise<"slow">((r) => { timer = setTimeout(r, Math.min(RECEIVE_MS, begin.by - Date.now()) + 1, "slow"); });
      const form = await Promise.race([req.formData().catch(() => null), slow]).finally(() => clearTimeout(timer));
      if (form === "slow" && begin.queued) throw new NotBegun(true);
      if (form === "slow") throw new UploadRefused(408, "The upload took too long to arrive.");
      const f = form?.get("file");
      if (!(f instanceof File)) throw new UploadRefused(400, 'Send the file as multipart form data in a field named "file".');
      return keepUpload(m, { name: f.name, mime: f.type || null, data: new Uint8Array(await f.arrayBuffer()) }, begin);
    }, beginBy(startedAt, "sent")));
  } catch (e) {
    return failed(e);
  }
}

/** {name, size, type} → where to PUT the file; {key} → that file, read and kept. */
async function throughStorage(m: Caller, body: { key?: unknown; name?: string; size?: number; type?: string }, begin: Begin) {
  if (body.key === undefined) {
    const refused = refuseUpload(body);
    if (refused) return refuse(Number(body.size) > 0 ? 413 : 400, sentence("en", refused));
    const t = await startUpload(m.org.id, body as UploadRequest);
    return NextResponse.json({ upload_url: t.url, method: t.method, headers: t.headers, key: t.key });
  }
  try {
    const f = await takeUpload(m.org.id, body.key);
    if (!f) throw new UploadRefused(400, "Nothing was uploaded under this key, or it is not yours. PUT the file to upload_url first.");
    return NextResponse.json(await reading((turn) => keepUpload(m, { ...f, key: body.key as string }, turn), begin));
  } catch (e) {
    if (e instanceof NotBegun) await dropUpload(body.key as string);
    return failed(e);
  }
}

function failed(e: unknown) {
  if (e instanceof NotBegun) return refuse(503, `Allpage could not read this file: ${sentence("en", e.said)}`);
  if (e instanceof UploadRefused) return refuse(e.status, e.message);
  logFailure("connector upload", e);
  if (e instanceof CommitUnknown) return refuse(500, "Allpage can't tell whether this file was kept because of an internal error. Check before you upload it again; if it keeps happening, tell the user to contact the site's administrator.");
  return refuse(500, "Allpage could not keep this file because of an internal error.");
}
