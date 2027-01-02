import { NextRequest, NextResponse } from "next/server";
import { filesOf, openBatch, type Opened } from "@/lib/connect/files";
import { fromOurPage } from "@/lib/connect/request";
import { keepUpload, reading, UploadRefused } from "@/lib/connector/generation";
import { describeReadError, logFailure } from "@/lib/errors";
import { beginBy } from "@/lib/extract/read-limits";
import { NotBegun } from "@/lib/extract/turn";
import { msg, type Message, type Refused } from "@/lib/i18n/errors";
import { countConnect } from "@/lib/password-tries";
import { currentUser } from "@/lib/tenant";
import { dropUpload, takeUpload } from "@/lib/uploads";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // what a file may take is in lib/extract/read-limits.ts

const refuse = (status: number, error: Message) => NextResponse.json({ error } satisfies Refused, { status });
const received = async (m: Opened["m"]) => NextResponse.json({ files: (await filesOf(m, m.batch.id)).map((f) => ({ name: f.name, key: f.key })) });

/**
 * For /connect/files, where someone adds files for their AI app: { note } → the files that arrived; { note, key } → the same after
 * reading and keeping the file that /api/uploads put at `key`. Their sign-in is what counts; the note only says which batch.
 */
export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  if (!fromOurPage(req.headers)) return refuse(403, msg("forbidden"));
  const { note, key } = await req.json().catch(() => ({}));
  const user = await currentUser();
  if (!user) return refuse(401, msg("unauthorized"));
  const opened = await openBatch("page", note);
  if (typeof opened === "string") return refuse(410, msg(opened === "expired" ? "upload.expired" : "upload.ended"));
  const { m } = opened;
  if (m.user.id !== user.id) return refuse(403, msg("upload.otherAccount"));
  if (key === undefined) return received(m);
  const wait = await countConnect("files", m.batch.id);
  if (wait) return refuse(429, msg("upload.wait", { n: wait }));
  let file: Awaited<ReturnType<typeof takeUpload>>;
  try { file = await takeUpload(m.org.id, key); } catch (e) { return refuse(503, describeReadError(e, { stage: "read upload" })); }
  if (!file) return refuse(400, msg("upload.missing"));
  const { data, name, mime } = file;
  try {
    await reading((begin) => keepUpload(m, { data, name, mime, key }, begin), beginBy(startedAt, "stored"));
    return await received(m);
  } catch (e) {
    if (e instanceof NotBegun) {
      await dropUpload(key);
      return refuse(503, e.said);
    }
    if (e instanceof UploadRefused) {
      if (e.status === 401) await dropUpload(key);
      return refuse(e.status, e.said ?? msg("upload.missing"));
    }
    logFailure("connector upload", e);
    return refuse(500, msg("upload.unsure"));
  }
}
