import { after, NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { isUserActiveForShare } from "@/lib/account-status";
import { db, withTransaction } from "@/lib/db";
import { knowledgeFiles, type PageText } from "@/lib/db/schema";
import { extractNewFile } from "@/lib/ai/extract";
import { readUpload } from "@/lib/ai/vision";
import { describeReadError } from "@/lib/errors";
import { kindFromName } from "@/lib/extract/text";
import { msg, type Message, type Refused } from "@/lib/i18n/errors";
import { progressMark, stagesOf } from "@/lib/knowledge/progress";
import { currentMembership, currentUser, memberOfSpace } from "@/lib/tenant";
import { beginBy } from "@/lib/extract/read-limits";
import { NotBegun } from "@/lib/extract/turn";
import { dropUpload, takeUpload } from "@/lib/uploads";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // the file is read before the answer, and its cards are extracted in after()

/** How far the files of the knowledge base are, as a mark that changes when one moves on: ?space= → { mark }. Only for the space the page would show. */
export async function GET(req: NextRequest) {
  if (!(await currentUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const m = await currentMembership();
  if (!m || m.org.id !== req.nextUrl.searchParams.get("space")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const files = await db.select({ id: knowledgeFiles.id, status: knowledgeFiles.status, cardsExtracted: knowledgeFiles.cardsExtracted, updatedAt: knowledgeFiles.updatedAt })
    .from(knowledgeFiles).where(and(eq(knowledgeFiles.orgId, m.org.id), eq(knowledgeFiles.purpose, "knowledge")));
  return NextResponse.json({ mark: progressMark(stagesOf(files)) }, { headers: { "cache-control": "no-store" } });
}

/**
 * Adds an uploaded file ({ key } from /api/uploads) to the knowledge base of ?space= and has its cards extracted after the
 * answer. One file a request, so that none takes another's time. `current`: loading the page again would still show this space.
 */
export async function POST(req: NextRequest) {
  const requestedAt = Date.now();
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const m = await memberOfSpace(req.nextUrl.searchParams.get("space"));
  if (!m) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const { key } = await req.json().catch(() => ({}));
  let f: Awaited<ReturnType<typeof takeUpload>>;
  try { f = await takeUpload(m.org.id, key); } catch (e) { return NextResponse.json({ error: describeReadError(e, { stage: "read upload" }) } satisfies Refused, { status: 503 }); }
  if (!f) return NextResponse.json({ error: msg("upload.missing") } satisfies Refused, { status: 400 });
  let kind = kindFromName(f.name, f.mime ?? "");
  let pages: PageText[] = [];
  let error: Message | null = null;
  try { ({ kind, pages } = await readUpload(f.data, f.name, { orgId: m.org.id, userId: user.id }, beginBy(requestedAt, "stored"))); } catch (e) {
    error = describeReadError(e, { stage: "read upload" });
    if (e instanceof NotBegun) { await dropUpload(key); return NextResponse.json({ error } satisfies Refused, { status: 503 }); }
  }
  const row = await withTransaction(async (tx) => {
    if (!(await isUserActiveForShare(tx, user.id))) return null;
    const [inserted] = await tx.insert(knowledgeFiles).values({ orgId: m.org.id, name: f.name, kind, mime: f.mime, size: f.data.byteLength, storageKey: key, pages, pageCount: pages.length, status: error ? "failed" : "uploaded", error, uploadedBy: user.id }).returning();
    return inserted;
  });
  if (!row) {
    await dropUpload(key);
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!error) after(() => extractNewFile(m.org.id, row.id, requestedAt));
  return NextResponse.json({ fileId: row.id, current: (await currentMembership())?.org.id === m.org.id });
}
