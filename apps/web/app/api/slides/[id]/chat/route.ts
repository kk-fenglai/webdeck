import { after, NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { alertAccount } from "@/lib/account-alerts";
import { db } from "@/lib/db";
import { deckMessages, decks } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";
import { getLang } from "@/lib/i18n/server";
import { currentProject, currentUser } from "@/lib/tenant";
import { unlinkedAttachments } from "@/lib/slides/content";
import { requireLevel } from "@/lib/slides/permissions";
import { busyMessage, lockHolderName, releaseLock, takeLock } from "@/lib/pages/lock";
import { TURN_BUDGET_MS } from "@/lib/time-budget";
import { watchTurnStop } from "@/lib/pages/turn-stop";
import { turnResponse } from "@/lib/pages/turn-stream";
import { MAX_MESSAGE, runTurn } from "@/lib/slides/run-turn";
import { loadDeckData, loadSources } from "@/lib/slides/store";
import { markOf } from "@/lib/slides/draft";
import { signDeckImages } from "@/lib/slides/images";
import { allImageIds } from "@/lib/pages/slots";
import { reportSlides } from "@/lib/slides/turn";
import { markFailedTurns } from "@/lib/slides/studio";
import { msg, type Refused } from "@/lib/i18n/errors";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * retryOf: id of an earlier failed user message this turn replaces; it is deleted so it does not come back.
 * mark: the slides (markOf) `slideIndex` was chosen on.
 */
type Body = { message: string; slideIndex: number | null; attachments: string[]; retryOf: string | null; mark: string | null };

function parseBody(raw: unknown): Body | null {
  if (!raw || typeof raw !== "object") return null;
  const { message, slideIndex = null, attachments = [], retryOf = null, mark = null } = raw as Record<string, unknown>;
  if (typeof message !== "string" || !message.trim() || message.length > MAX_MESSAGE) return null;
  if (slideIndex !== null && !(Number.isInteger(slideIndex) && (slideIndex as number) >= 0)) return null;
  if (!Array.isArray(attachments) || attachments.length > 20 || !attachments.every((a) => typeof a === "string")) return null;
  if (retryOf !== null && !(typeof retryOf === "string" && retryOf.length <= 64)) return null;
  if (mark !== null && typeof mark !== "string") return null;
  return { mark, message: message.trim(), slideIndex: slideIndex as number | null, attachments: attachments as string[], retryOf: retryOf as string | null };
}

/**
 * One chat turn of the report studio. Sends `turn` with the stored user message id, then streams the model
 * output as server-sent events named after ReportEvent.type (data, slide, reply, error); after a clean end it
 * verifies, merges and saves the turn and sends a final `done` event, or `answered` when the AI only replied. Nothing
 * is saved on error. The turn runs under the page's lock and goes on when the client disconnects; while the lock is
 * held, by anyone, when a file it names was removed, or when the slides changed since one of them was chosen, the answer is 409 and the message is not stored.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const m = await currentProject(id);
  if (!m || m.deck.kind !== "slides") return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    await requireLevel(m.user.id, m.org.id, m.deck, "edit");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = parseBody(await req.json().catch(() => null));
  if (!body) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const { message, slideIndex, attachments, retryOf, mark } = body;

  const uiLang = await getLang();
  // One turn at a time, by anyone and also by this user (another tab, a double submit): the lock also tells a page
  // opened meanwhile that it is being written.
  const lockToken = await takeLock(m.deck.id, m.user.id, { renew: false });
  if (!lockToken) {
    return NextResponse.json({ error: busyMessage(await lockHolderName(m.deck.id, m.user.id)) } satisfies Refused, { status: 409 });
  }
  const release = () => releaseLock(m.deck.id, m.user.id, lockToken).catch((e) => logFailure("release page lock", e, { deck: m.deck.id }));
  const read = () => Promise.all([
    db.select().from(decks).where(eq(decks.id, m.deck.id)).limit(1),
    db.select({ id: deckMessages.id, role: deckMessages.role, content: deckMessages.content, attachments: deckMessages.attachments }).from(deckMessages).where(eq(deckMessages.deckId, m.deck.id)).orderBy(asc(deckMessages.createdAt)),
    loadDeckData(m.deck.id),
    loadSources(m.deck.id),
  ]);
  let userMessage: typeof deckMessages.$inferSelect;
  let given: Awaited<ReturnType<typeof read>>;
  let deck: typeof decks.$inferSelect, slides: string[];
  try {
    // Read under the lock: a save that came in just before it is part of what the AI is given, a file removed just before
    // it is not, and none can be removed from here on.
    given = await read();
    const [[fresh], stored, , sources] = given;
    if (!fresh) { await release(); return NextResponse.json({ error: "not found" }, { status: 404 }); }
    deck = fresh;
    slides = reportSlides(deck.markdown);
    const gone = unlinkedAttachments(attachments, sources.map((s) => s.id));
    if (gone.length) {
      await release();
      return NextResponse.json({ error: msg("source.gone"), gone } satisfies Refused, { status: 409 });
    }
    if (slideIndex !== null && mark !== null && markOf(deck.markdown) !== mark) {
      await release();
      return NextResponse.json({ error: msg("slides.changed") } satisfies Refused, { status: 409 });
    }
    if (slideIndex !== null && slideIndex >= slides.length) { await release(); return NextResponse.json({ error: "slide not found" }, { status: 400 }); }
    // Only a user message that never got a reply may be replaced (and only in this deck).
    const replaced = retryOf ? markFailedTurns(stored).find((s) => s.id === retryOf && s.failed) : undefined;
    if (replaced) await db.delete(deckMessages).where(and(eq(deckMessages.id, replaced.id), eq(deckMessages.deckId, deck.id)));
    [userMessage] = await db.insert(deckMessages).values({ deckId: deck.id, userId: m.user.id, role: "user", content: message, attachments, slideIndex }).returning();
  } catch (e) {
    await release();
    throw e;
  }

  const [, stored, data, sources] = given;
  return turnResponse(async (send) => {
    const watch = watchTurnStop({ deckId: deck.id, userId: m.user.id, token: lockToken });
    const deadline = AbortSignal.timeout(TURN_BUDGET_MS);
    const signal = AbortSignal.any([watch.signal, deadline]);
    try {
      send({ type: "turn", messageId: userMessage.id, token: lockToken.toISOString() });
      // released before the last event: whoever hears that the turn ended may start the next one at once
      const turn = await runTurn({
        deck, org: m.org, userId: m.user.id, message, turnId: userMessage.id, slideIndex, uiLang, slides, page: !deck.departmentId,
        stored, data, sources, mayAsk: true, lockToken, signal, onEvent: send,
      }).finally(release);
      if (turn.status === "saved") {
        const images = await signDeckImages(deck.id, { ids: allImageIds(turn.markdown) });
        send({ type: "done", markdown: turn.markdown, mark: markOf(turn.markdown), data: turn.data, notices: turn.notices, versionId: turn.versionId, receipt: turn.receipt, images });
      }
      else if (turn.status === "replied") send({ type: "answered" });
      else if (turn.status === "aborted" && watch.signal.aborted) send({ type: "stopped" });
      else send({ type: "error", message: turn.status === "aborted" ? msg("timeout") : turn.message });
    } finally {
      watch.dispose();
    }
  }, (work) => after(work.then(() => alertAccount(m.user.id))));
}
