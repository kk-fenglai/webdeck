import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { deckSources, knowledgeFiles } from "@/lib/db/schema";
import { describeReadError } from "@/lib/errors";
import { currentProject, currentUser } from "@/lib/tenant";
import { requireLevel } from "@/lib/slides/permissions";
import { kindFromName } from "@/lib/extract/text";
import { takeUpload } from "@/lib/uploads";
import { readUpload } from "@/lib/ai/vision";
import { msg, type Message, type Refused } from "@/lib/i18n/errors";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Attaches an uploaded file ({ key } from /api/uploads) to a slides or free page chat: extracts text, picture descriptions and spreadsheet cells synchronously, and links it
 * to the deck through deck_sources. Its purpose keeps it out of the knowledge base, and no product-card extraction is run.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const m = await currentProject(id);
  if (!m) return NextResponse.json({ error: "not found" }, { status: 404 });
  const { deck } = m;
  try {
    await requireLevel(m.user.id, m.org.id, deck, "edit");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { key } = await req.json().catch(() => ({}));
  const f = await takeUpload(m.org.id, key);
  if (!f) return NextResponse.json({ error: msg("upload.missing") } satisfies Refused, { status: 400 });

  let kind = kindFromName(f.name, f.mime ?? "");
  const data = f.data;
  let content: Pick<Awaited<ReturnType<typeof readUpload>>, "pages" | "sheets"> = { pages: [], sheets: null };
  let status: "uploaded" | "failed" = "uploaded";
  let error: Message | null = null;
  try {
    const read = await readUpload(data, f.name, { orgId: m.org.id, userId: m.user.id });
    content = read;
    kind = read.kind;
  } catch (e) { status = "failed"; error = describeReadError(e, { stage: "read upload", deck: deck.id }); }

  const [row] = await db.insert(knowledgeFiles).values({
    orgId: m.org.id, name: f.name, kind, mime: f.mime, size: data.byteLength, storageKey: key,
    pages: content.pages, pageCount: content.pages.length, sheets: content.sheets,
    purpose: "report", status, error, uploadedBy: m.user.id, // kind-audit:ok
  }).returning();
  await db.insert(deckSources).values({ deckId: deck.id, fileId: row.id }).onConflictDoNothing();
  return NextResponse.json({ fileId: row.id, name: row.name, status: row.status, error: row.error } satisfies Refused);
}
