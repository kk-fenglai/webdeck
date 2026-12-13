import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckMessages, decks } from "@/lib/db/schema";
import { currentMembership } from "@/lib/tenant";
import { unlinkedAttachments } from "@/lib/slides/content";
import { requireLevel } from "@/lib/slides/permissions";
import { MAX_MESSAGE, runTurn } from "@/lib/slides/run-turn";
import { loadDeckData, loadSources } from "@/lib/slides/store";
import { reportSlides } from "@/lib/slides/turn";
import { markFailedTurns } from "@/lib/slides/studio";
import { isSlides } from "@/lib/kinds";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** retryOf: id of an earlier failed user message this turn replaces; it is deleted so it does not come back. */
type Body = { message: string; slideIndex: number | null; attachments: string[]; retryOf: string | null };

function parseBody(raw: unknown): Body | null {
  if (!raw || typeof raw !== "object") return null;
  const { message, slideIndex = null, attachments = [], retryOf = null } = raw as Record<string, unknown>;
  if (typeof message !== "string" || !message.trim() || message.length > MAX_MESSAGE) return null;
  if (slideIndex !== null && !(Number.isInteger(slideIndex) && (slideIndex as number) >= 0)) return null;
  if (!Array.isArray(attachments) || attachments.length > 20 || !attachments.every((a) => typeof a === "string")) return null;
  if (retryOf !== null && !(typeof retryOf === "string" && retryOf.length <= 64)) return null;
  return { message: message.trim(), slideIndex: slideIndex as number | null, attachments: attachments as string[], retryOf: retryOf as string | null };
}

/**
 * One chat turn of the report studio. Sends `turn` with the stored user message id, then streams the model
 * output as server-sent events named after ReportEvent.type (data, slide, reply, error); after a clean end it
 * verifies, merges and saves the turn and sends a final `done` event. Nothing is saved on error or when the client disconnects.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await currentMembership();
  if (!m) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || !isSlides(deck.kind)) return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    await requireLevel(m.user.id, m.org.id, deck, "edit");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = parseBody(await req.json().catch(() => null));
  if (!body) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const { message, slideIndex, attachments, retryOf } = body;
  const slides = reportSlides(deck.markdown);
  if (slideIndex !== null && slideIndex >= slides.length) return NextResponse.json({ error: "slide not found" }, { status: 400 });

  const [stored, data, sources] = await Promise.all([
    db.select({ id: deckMessages.id, role: deckMessages.role, content: deckMessages.content }).from(deckMessages).where(eq(deckMessages.deckId, deck.id)).orderBy(asc(deckMessages.createdAt)),
    loadDeckData(deck.id),
    loadSources(deck.id),
  ]);
  if (unlinkedAttachments(attachments, sources.map((s) => s.id)).length) return NextResponse.json({ error: "bad attachments" }, { status: 400 });
  // Only a user message that never got a reply may be replaced (and only in this deck).
  const replaced = retryOf ? markFailedTurns(stored).find((s) => s.id === retryOf && s.failed) : undefined;
  if (replaced) await db.delete(deckMessages).where(and(eq(deckMessages.id, replaced.id), eq(deckMessages.deckId, deck.id)));
  const [userMessage] = await db.insert(deckMessages).values({ deckId: deck.id, userId: m.user.id, role: "user", content: message, attachments, slideIndex }).returning();

  const abort = new AbortController();
  if (req.signal.aborted) abort.abort();
  else req.signal.addEventListener("abort", () => abort.abort(), { once: true });
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (ev: { type: string } & Record<string, unknown>) => {
        if (abort.signal.aborted) return;
        try { controller.enqueue(encoder.encode(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)); } catch { abort.abort(); }
      };
      send({ type: "turn", messageId: userMessage.id });
      try {
        const turn = await runTurn({
          deck, org: m.org, userId: m.user.id, message, slideIndex, slides, page: !deck.departmentId,
          stored, data, sources, signal: abort.signal, onEvent: send,
        });
        if (turn.status === "saved") send({ type: "done", markdown: turn.markdown, data: turn.data, notices: turn.notices, versionId: turn.versionId });
        else if (turn.status === "failed") send({ type: "error", message: turn.message });
      } finally {
        try { controller.close(); } catch { /* already closed by a disconnect */ }
      }
    },
    cancel() { abort.abort(); },
  });

  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" },
  });
}
