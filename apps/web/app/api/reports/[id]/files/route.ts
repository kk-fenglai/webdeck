import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckSources, decks, knowledgeFiles } from "@/lib/db/schema";
import { currentMembership } from "@/lib/tenant";
import { requireLevel } from "@/lib/reports/permissions";
import { spaceKind } from "@/lib/kinds";
import { kindFromName } from "@/lib/extract/text";
import { takeUpload } from "@/lib/uploads";
import { readUpload } from "@/lib/ai/vision";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Attaches an uploaded file ({ key } from /api/uploads) to a report or free page chat: extracts text, picture descriptions and spreadsheet cells synchronously, and links it
 * to the report through deck_sources. purpose "report" keeps it out of the knowledge base, and no product-card
 * extraction is run.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await currentMembership();
  if (!m) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || !spaceKind(deck.kind)) return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    await requireLevel(m.user.id, m.org.id, deck, "edit");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { key } = await req.json().catch(() => ({}));
  const f = await takeUpload(m.org.id, key);
  if (!f) return NextResponse.json({ error: "文件没有上传成功，请重试" }, { status: 400 });

  let kind = kindFromName(f.name, f.mime ?? "");
  const data = f.data;
  let content: Pick<Awaited<ReturnType<typeof readUpload>>, "pages" | "sheets"> = { pages: [], sheets: null };
  let status: "uploaded" | "failed" = "uploaded";
  let error: string | null = null;
  try {
    const read = await readUpload(data, f.name, { orgId: m.org.id, userId: m.user.id });
    content = read;
    kind = read.kind;
  } catch (e) { status = "failed"; error = `读取失败：${(e as Error).message}`; }

  const [row] = await db.insert(knowledgeFiles).values({
    orgId: m.org.id, name: f.name, kind, mime: f.mime, size: data.byteLength, storageKey: key,
    pages: content.pages, pageCount: content.pages.length, sheets: content.sheets,
    purpose: "report", status, error, uploadedBy: m.user.id,
  }).returning();
  await db.insert(deckSources).values({ deckId: deck.id, fileId: row.id }).onConflictDoNothing();
  return NextResponse.json({ fileId: row.id, name: row.name, status: row.status, error: row.error });
}
