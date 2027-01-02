import { NextRequest, NextResponse } from "next/server";
import { isUserActiveForShare } from "@/lib/account-status";
import { withTransaction } from "@/lib/db";
import { deckSources, knowledgeFiles } from "@/lib/db/schema";
import { describeReadError } from "@/lib/errors";
import { currentProject, currentUser } from "@/lib/tenant";
import { requireLevel } from "@/lib/slides/permissions";
import { chooseInternal, internalColumnsOf, type InternalColumns } from "@/lib/slides/internal-choice";
import { removeFile } from "@/lib/slides/remove-file";
import { internalNames } from "@/lib/slides/withheld";
import { kindFromName } from "@/lib/extract/text";
import { beginBy } from "@/lib/extract/read-limits";
import { NotBegun } from "@/lib/extract/turn";
import { dropUpload, takeUpload } from "@/lib/uploads";
import { readUpload } from "@/lib/ai/vision";
import { msg, type Message, type Refused } from "@/lib/i18n/errors";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // what a file may take is in lib/extract/read-limits.ts

/** The project with the caller, who may edit it, or the answer that refuses them. */
async function editor(ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const m = await currentProject(id);
  if (!m) return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    await requireLevel(m.user.id, m.org.id, m.deck, "edit");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  return m;
}

/**
 * Attaches an uploaded file ({ key } from /api/uploads) to a slides or free page chat: extracts text, picture descriptions and spreadsheet cells synchronously, and links it
 * to the deck through deck_sources. Its purpose keeps it out of the knowledge base, and no product-card extraction is run.
 * `internal` names the columns that look internal, which the AI is not given until the project includes them (PATCH).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const begin = beginBy(Date.now(), "stored");
  const m = await editor(ctx);
  if (m instanceof NextResponse) return m;
  const { deck } = m;
  const { key } = await req.json().catch(() => ({}));
  let f: Awaited<ReturnType<typeof takeUpload>>;
  try { f = await takeUpload(m.org.id, key); } catch (e) { return NextResponse.json({ error: describeReadError(e, { stage: "read upload", deck: deck.id }) } satisfies Refused, { status: 503 }); }
  if (!f) return NextResponse.json({ error: msg("upload.missing") } satisfies Refused, { status: 400 });

  let kind = kindFromName(f.name, f.mime ?? "");
  const data = f.data;
  let content: Pick<Awaited<ReturnType<typeof readUpload>>, "pages" | "sheets"> = { pages: [], sheets: null };
  let status: "uploaded" | "failed" = "uploaded";
  let error: Message | null = null;
  try {
    const read = await readUpload(data, f.name, { orgId: m.org.id, userId: m.user.id }, begin);
    content = read;
    kind = read.kind;
  } catch (e) {
    status = "failed"; error = describeReadError(e, { stage: "read upload", deck: deck.id });
    if (e instanceof NotBegun) { await dropUpload(key); return NextResponse.json({ error } satisfies Refused, { status: 503 }); }
  }

  const row = await withTransaction(async (tx) => {
    if (!(await isUserActiveForShare(tx, m.user.id))) return null;
    const [inserted] = await tx.insert(knowledgeFiles).values({
      orgId: m.org.id, name: f.name, kind, mime: f.mime, size: data.byteLength, storageKey: key,
      pages: content.pages, pageCount: content.pages.length, sheets: content.sheets,
      purpose: "report", status, error, uploadedBy: m.user.id, // kind-audit:ok
    }).returning();
    await tx.insert(deckSources).values({ deckId: deck.id, fileId: inserted.id }).onConflictDoNothing();
    return inserted;
  });
  if (!row) {
    await dropUpload(key);
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const columns = internalNames(row.sheets);
  const internal: InternalColumns | null = columns.length ? { columns, included: false } : null;
  return NextResponse.json({ fileId: row.id, name: row.name, status: row.status, error: row.error, internal } satisfies Refused);
}

/** { fileId, include }: whether the AI is given the internal columns of an attached file, from this project's next turn on. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await editor(ctx);
  if (m instanceof NextResponse) return m;
  const { fileId, include } = await req.json().catch(() => ({}));
  if (typeof fileId !== "string" || typeof include !== "boolean") return NextResponse.json({ error: "bad request" }, { status: 400 });
  if (!(await chooseInternal(m.deck.id, fileId, include))) return NextResponse.json({ error: msg("source.choice") } satisfies Refused, { status: 409 });
  return NextResponse.json({ internal: (await internalColumnsOf(m.deck.id))[fileId] ?? null });
}

/**
 * { fileId, deletes }: takes a file out of the project's sources (removeFile), and answers where its figures are still shown.
 * `deletes` is what the person agreed to: that the file is deleted for good, or that it is not. Without it, or when it is
 * no longer so, nothing changes and the answer is 409 with { deletes } as it is now.
 */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await editor(ctx);
  if (m instanceof NextResponse) return m;
  const { fileId, deletes } = await req.json().catch(() => ({}));
  if (typeof fileId !== "string") return NextResponse.json({ error: "bad request" }, { status: 400 });
  const removed = await removeFile(m.deck.id, fileId, typeof deletes === "boolean" ? deletes : null);
  if (removed === "busy") return NextResponse.json({ error: msg("source.busy") } satisfies Refused, { status: 409 });
  return NextResponse.json(removed, { status: "deletes" in removed ? 409 : 200 });
}
