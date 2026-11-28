import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckSources, decks, knowledgeFiles } from "@/lib/db/schema";
import { currentMembership } from "@/lib/tenant";
import { requireLevel } from "@/lib/reports/permissions";
import { putObject } from "@/lib/storage";
import { kindFromName, MAX_FILE_BYTES } from "@/lib/extract/text";
import { readUpload } from "@/lib/ai/vision";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Attaches a file to a report chat: stores it, extracts text, picture descriptions and spreadsheet cells synchronously, and links it
 * to the report through deck_sources. purpose "report" keeps it out of the knowledge base, and no product-card
 * extraction is run.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await currentMembership();
  if (!m) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || deck.kind !== "report") return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    await requireLevel(m.user.id, m.org.id, deck, "edit");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const form = await req.formData().catch(() => null);
  const f = form?.get("file");
  if (!(f instanceof File) || f.size === 0) return NextResponse.json({ error: "bad request" }, { status: 400 });
  if (f.size > MAX_FILE_BYTES) return NextResponse.json({ error: "文件超过 50MB" }, { status: 413 });

  let kind = kindFromName(f.name, f.type);
  const data = new Uint8Array(await f.arrayBuffer());
  const key = `${m.org.id}/${crypto.randomUUID()}/${encodeURIComponent(f.name)}`;
  await putObject(key, data, f.type || undefined);
  let content: Pick<Awaited<ReturnType<typeof readUpload>>, "pages" | "sheets"> = { pages: [], sheets: null };
  let status: "uploaded" | "failed" = "uploaded";
  let error: string | null = null;
  try {
    const read = await readUpload(data, f.name, { orgId: m.org.id, userId: m.user.id });
    content = read;
    kind = read.kind;
  } catch (e) { status = "failed"; error = `读取失败：${(e as Error).message}`; }

  const [row] = await db.insert(knowledgeFiles).values({
    orgId: m.org.id, name: f.name, kind, mime: f.type || null, size: f.size, storageKey: key,
    pages: content.pages, pageCount: content.pages.length, sheets: content.sheets,
    purpose: "report", status, error, uploadedBy: m.user.id,
  }).returning();
  await db.insert(deckSources).values({ deckId: deck.id, fileId: row.id }).onConflictDoNothing();
  return NextResponse.json({ fileId: row.id, name: row.name, status: row.status, error: row.error });
}
