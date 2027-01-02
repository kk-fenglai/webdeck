import { after, NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { alertAccount } from "@/lib/account-alerts";
import { isUserSuspended } from "@/lib/account-status";
import { authorOf } from "@/lib/author";
import { db } from "@/lib/db";
import { deckMessages } from "@/lib/db/schema";
import { msg, type Refused } from "@/lib/i18n/errors";
import { getLang } from "@/lib/i18n/server";
import { currentProject, currentUser } from "@/lib/tenant";
import { unlinkedAttachments } from "@/lib/slides/content";
import { requireLevel } from "@/lib/slides/permissions";
import { MAX_MESSAGE } from "@/lib/slides/run-turn";
import { pageAttachments, readOf } from "@/lib/slides/source-text";
import { loadSources } from "@/lib/slides/store";
import { markFailedTurns } from "@/lib/slides/studio";
import { completedTurns } from "@/lib/slides/turn";
import { busyMessage, lockHolderName, releaseLock, takeLock } from "@/lib/pages/lock";
import { runPageTurn } from "@/lib/pages/run-page-turn";
import { watchTurnStop } from "@/lib/pages/turn-stop";
import { turnResponse } from "@/lib/pages/turn-stream";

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
 * PageEvent.type (progress, images, reply) and a final `done` or `error`. Nothing is saved on error; the turn
 * goes on when the client disconnects. Takes the page's lock before storing the message, and answers 409 without storing it while the
 * lock is held, by anyone.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const m = await currentProject(id);
  if (!m || m.deck.kind !== "page") return NextResponse.json({ error: "not found" }, { status: 404 });
  const { deck } = m;
  try {
    await requireLevel(m.user.id, m.org.id, deck, "edit");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = parseBody(await req.json().catch(() => null));
  if (!body) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const { message, attachments, retryOf } = body;
  const uiLang = await getLang();
  // Strict: a turn already running, by anyone and also by this user (another tab, a double submit), keeps this one out
  // before its message is stored. From here the lock is released by runPageTurn, or below if storing fails.
  const lockToken = await takeLock(deck.id, m.user.id, { renew: false });
  if (!lockToken) {
    if (await isUserSuspended(m.user.id)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    return NextResponse.json({ error: busyMessage(await lockHolderName(deck.id, m.user.id)) } satisfies Refused, { status: 409 });
  }
  const read = () => Promise.all([
    db.select({ id: deckMessages.id, role: deckMessages.role, content: deckMessages.content }).from(deckMessages).where(eq(deckMessages.deckId, deck.id)).orderBy(asc(deckMessages.createdAt)),
    loadSources(deck.id),
  ]);
  let userMessage: typeof deckMessages.$inferSelect;
  let given: Awaited<ReturnType<typeof read>>;
  try {
    // under the lock: a file cannot be removed from here on, so one that was removed is not in it
    given = await read();
    const [stored, sources] = given;
    const gone = unlinkedAttachments(attachments, sources.map((s) => s.id));
    if (gone.length) {
      await releaseLock(deck.id, m.user.id, lockToken);
      return NextResponse.json({ error: msg("source.gone"), gone } satisfies Refused, { status: 409 });
    }
    // Only a user message that never got a reply may be replaced (and only in this deck).
    const replaced = retryOf ? markFailedTurns(stored).find((s) => s.id === retryOf && s.failed) : undefined;
    if (replaced) await db.delete(deckMessages).where(and(eq(deckMessages.id, replaced.id), eq(deckMessages.deckId, deck.id)));
    [userMessage] = await db.insert(deckMessages).values({ deckId: deck.id, userId: m.user.id, role: "user", content: message, attachments }).returning();
  } catch (e) {
    await releaseLock(deck.id, m.user.id, lockToken).catch(() => {});
    throw e;
  }

  const [stored, sources] = given;
  return turnResponse(async (send) => {
    const watch = watchTurnStop({ deckId: deck.id, userId: m.user.id, token: lockToken });
    try {
      send({ type: "turn", messageId: userMessage.id, token: lockToken.toISOString() });
      const turn = await runPageTurn({
        deck, userId: m.user.id, message, turnId: userMessage.id, replyContext: { earlier: stored.filter((s) => s.role === "user").map((s) => s.content), uiLang }, history: completedTurns(stored, 3), author: authorOf(m.org), signal: watch.signal, onEvent: send, lockHeld: true, lockToken, read: readOf(sources),
        attachments: pageAttachments(sources),
      });
      if (turn.status === "saved") send({ type: "done", notices: turn.notices, versionId: turn.versionId, receipt: turn.receipt });
      else if (turn.status === "replied") send({ type: "answered" });
      else if (turn.status === "aborted") send({ type: "stopped" });
      else send({ type: "error", message: turn.message });
    } finally {
      watch.dispose();
    }
  }, (work) => after(work.then(() => alertAccount(m.user.id))));
}
