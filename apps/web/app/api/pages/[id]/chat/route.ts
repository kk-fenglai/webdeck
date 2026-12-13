import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckMessages, decks } from "@/lib/db/schema";
import { currentMembership } from "@/lib/tenant";
import { unlinkedAttachments } from "@/lib/reports/content";
import { requireLevel } from "@/lib/reports/permissions";
import { MAX_MESSAGE } from "@/lib/reports/run-turn";
import { sourceBody } from "@/lib/reports/source-text";
import { loadSources } from "@/lib/reports/store";
import { markFailedTurns } from "@/lib/reports/studio";
import { acquireLock, busyMessage, lockHolderName, releaseLock } from "@/lib/pages/lock";
import { runPageTurn, type PageEvent } from "@/lib/pages/run-page-turn";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** retryOf: id of an earlier failed user message this turn replaces; it is deleted so it does not come back. */
type Body = { message: string; attachments: string[]; retryOf: string | null };

function parseBody(raw: unknown): Body | null {
  if (!raw || typeof raw !== "object") return null;
  const { message, attachments = [], retryOf = null } = raw as Record<string, unknown>;
  if (typeof message !== "string" || !message.trim() || message.length > MAX_MESSAGE) return null;
  if (!Array.isArray(attachments) || attachments.length > 20 || !attachments.every((a) => typeof a === "string")) return null;
  if (retryOf !== null && !(typeof retryOf === "string" && retryOf.length <= 64)) return null;
  return { message: message.trim(), attachments: attachments as string[], retryOf: retryOf as string | null };
}

/**
 * One chat turn of a free page. Sends `turn` with the stored user message id, then server-sent events named after
 * PageEvent.type (progress, images, reply) and a final `done` or `error`. Nothing is saved on error or when the
 * client disconnects. Takes the page's lock before storing the message, and answers 409 without storing it while the
 * lock is held, by anyone.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await currentMembership();
  if (!m) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || deck.kind !== "page") return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    await requireLevel(m.user.id, m.org.id, deck, "edit");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = parseBody(await req.json().catch(() => null));
  if (!body) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const { message, attachments, retryOf } = body;
  const [stored, sources] = await Promise.all([
    db.select({ id: deckMessages.id, role: deckMessages.role }).from(deckMessages).where(eq(deckMessages.deckId, deck.id)).orderBy(asc(deckMessages.createdAt)),
    loadSources(deck.id),
  ]);
  if (unlinkedAttachments(attachments, sources.map((s) => s.id)).length) return NextResponse.json({ error: "bad attachments" }, { status: 400 });
  // Strict: a turn already running, by anyone and also by this user (another tab, a double submit), keeps this one out
  // before its message is stored. From here the lock is released by runPageTurn, or below if storing fails.
  if (!(await acquireLock(deck.id, m.user.id, { renew: false }))) {
    return NextResponse.json({ error: busyMessage(await lockHolderName(deck.id, m.user.id)) }, { status: 409 });
  }
  let userMessage: typeof deckMessages.$inferSelect;
  try {
    // Only a user message that never got a reply may be replaced (and only in this deck).
    const replaced = retryOf ? markFailedTurns(stored).find((s) => s.id === retryOf && s.failed) : undefined;
    if (replaced) await db.delete(deckMessages).where(and(eq(deckMessages.id, replaced.id), eq(deckMessages.deckId, deck.id)));
    [userMessage] = await db.insert(deckMessages).values({ deckId: deck.id, userId: m.user.id, role: "user", content: message, attachments }).returning();
  } catch (e) {
    await releaseLock(deck.id, m.user.id).catch(() => {});
    throw e;
  }

  const abort = new AbortController();
  if (req.signal.aborted) abort.abort();
  else req.signal.addEventListener("abort", () => abort.abort(), { once: true });
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (ev: PageEvent | { type: "turn"; messageId: string }) => {
        if (abort.signal.aborted) return;
        try { controller.enqueue(encoder.encode(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)); } catch { abort.abort(); }
      };
      send({ type: "turn", messageId: userMessage.id });
      try {
        const turn = await runPageTurn({
          deck, userId: m.user.id, message, signal: abort.signal, onEvent: send, lockHeld: true,
          attachments: sources.map((s) => ({ id: s.id, name: s.name ?? "", text: sourceBody(s), isImage: s.kind === "image" })),
        });
        if (turn.status === "saved") send({ type: "done", versionId: turn.versionId });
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
