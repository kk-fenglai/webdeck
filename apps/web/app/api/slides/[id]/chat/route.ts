import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckMessages } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";
import { getLang } from "@/lib/i18n/server";
import { currentProject, currentUser } from "@/lib/tenant";
import { unlinkedAttachments } from "@/lib/slides/content";
import { requireLevel } from "@/lib/slides/permissions";
import { acquireLock, busyMessage, lockHolderName, releaseLock } from "@/lib/pages/lock";
import { turnResponse } from "@/lib/pages/turn-stream";
import { lastRun } from "@/lib/slides/last-run";
import { MAX_MESSAGE, runTurn } from "@/lib/slides/run-turn";
import { loadDeckData, loadSources } from "@/lib/slides/store";
import { reportSlides } from "@/lib/slides/turn";
import { markFailedTurns } from "@/lib/slides/studio";
import { msg, type Refused } from "@/lib/i18n/errors";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * retryOf: id of an earlier failed user message this turn replaces; it is deleted so it does not come back.
 * resume: write the slides still missing from a page that was saved in part. The message is then only what the chat shows.
 */
type Body = { message: string; slideIndex: number | null; attachments: string[]; retryOf: string | null; resume: boolean };

function parseBody(raw: unknown): Body | null {
  if (!raw || typeof raw !== "object") return null;
  const { message, slideIndex = null, attachments = [], retryOf = null, resume = false } = raw as Record<string, unknown>;
  if (typeof message !== "string" || !message.trim() || message.length > MAX_MESSAGE) return null;
  if (slideIndex !== null && !(Number.isInteger(slideIndex) && (slideIndex as number) >= 0)) return null;
  if (!Array.isArray(attachments) || attachments.length > 20 || !attachments.every((a) => typeof a === "string")) return null;
  if (retryOf !== null && !(typeof retryOf === "string" && retryOf.length <= 64)) return null;
  if (typeof resume !== "boolean" || (resume && slideIndex !== null)) return null;
  return { message: message.trim(), slideIndex: slideIndex as number | null, attachments: attachments as string[], retryOf: retryOf as string | null, resume };
}

/**
 * One chat turn of the report studio. Sends `turn` with the stored user message id, then streams the model
 * output as server-sent events named after ReportEvent.type (data, slide, reply, error); after a clean end it
 * verifies, merges and saves the turn and sends a final `done` event, or `answered` when the AI only replied. Nothing
 * is saved on error; of a new page that ran out of time or whose call failed, the finished slides are (`partial` on `done`). The turn runs under the page's lock and goes on when the client disconnects; while the lock is
 * held, by anyone, the answer is 409 and the message is not stored.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const m = await currentProject(id);
  if (!m || m.deck.kind !== "slides") return NextResponse.json({ error: "not found" }, { status: 404 });
  const { deck } = m;
  try {
    await requireLevel(m.user.id, m.org.id, deck, "edit");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = parseBody(await req.json().catch(() => null));
  if (!body) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const { message, slideIndex, attachments, retryOf, resume } = body;
  const slides = reportSlides(deck.markdown);
  if (slideIndex !== null && slideIndex >= slides.length) return NextResponse.json({ error: "slide not found" }, { status: 400 });

  const [stored, data, sources, uiLang] = await Promise.all([
    db.select({ id: deckMessages.id, role: deckMessages.role, content: deckMessages.content }).from(deckMessages).where(eq(deckMessages.deckId, deck.id)).orderBy(asc(deckMessages.createdAt)),
    loadDeckData(deck.id),
    loadSources(deck.id),
    getLang(),
  ]);
  if (unlinkedAttachments(attachments, sources.map((s) => s.id)).length) return NextResponse.json({ error: "bad attachments" }, { status: 400 });
  const unfinished = resume ? (await lastRun(deck)).unfinished : null;
  if (resume && !unfinished) return NextResponse.json({ error: "nothing to go on with" }, { status: 400 });
  // One turn at a time, by anyone and also by this user (another tab, a double submit): the lock also tells a page
  // opened meanwhile that it is being written.
  if (!(await acquireLock(deck.id, m.user.id, { renew: false }))) {
    return NextResponse.json({ error: busyMessage(await lockHolderName(deck.id, m.user.id)) } satisfies Refused, { status: 409 });
  }
  const release = () => releaseLock(deck.id, m.user.id).catch((e) => logFailure("release page lock", e, { deck: deck.id }));
  let userMessage: typeof deckMessages.$inferSelect;
  try {
    // Only a user message that never got a reply may be replaced (and only in this deck).
    const replaced = retryOf ? markFailedTurns(stored).find((s) => s.id === retryOf && s.failed) : undefined;
    if (replaced) await db.delete(deckMessages).where(and(eq(deckMessages.id, replaced.id), eq(deckMessages.deckId, deck.id)));
    [userMessage] = await db.insert(deckMessages).values({ deckId: deck.id, userId: m.user.id, role: "user", content: message, attachments, slideIndex }).returning();
  } catch (e) {
    await release();
    throw e;
  }

  return turnResponse(async (send) => {
    send({ type: "turn", messageId: userMessage.id });
    // released before the last event: whoever hears that the turn ended may start the next one at once
    const turn = await runTurn({
      deck, org: m.org, userId: m.user.id, message: unfinished?.instruction ?? message, slideIndex, uiLang, slides, page: !deck.departmentId,
      // the model goes on with the turn that was cut off, so it is shown the conversation before that one
      stored: unfinished ? stored.slice(0, stored.findLastIndex((s) => s.role === "user" && s.content === unfinished.instruction)) : stored,
      data, sources, mayAsk: true, resume, onEvent: send,
    }).finally(release);
    if (turn.status === "saved") send({ type: "done", markdown: turn.markdown, data: turn.data, notices: turn.notices, versionId: turn.versionId, partial: turn.partial });
    else if (turn.status === "replied") send({ type: "answered" });
    else send({ type: "error", message: turn.status === "aborted" ? msg("aborted") : turn.message });
  });
}
