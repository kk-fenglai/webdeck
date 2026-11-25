import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { and, asc, eq } from "drizzle-orm";
import type { DeckChart, DeckValue } from "@webdeck/deck";
import { db } from "@/lib/db";
import { deckMessages, decks } from "@/lib/db/schema";
import { currentMembership } from "@/lib/tenant";
import { unlinkedAttachments } from "@/lib/reports/content";
import { requireLevel } from "@/lib/reports/permissions";
import { loadDeckData, loadSources, saveTurn } from "@/lib/reports/store";
import { ReportStreamParser, type ReportEvent } from "@/lib/reports/stream";
import { completedTurns, reportSlides } from "@/lib/reports/turn";
import { markFailedTurns } from "@/lib/reports/studio";
import { titleFromFirstDraft } from "@/lib/first-turn";
import { streamReport } from "@/lib/ai/report";
import { describeAiError, logRun } from "@/lib/ai/client";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

const MAX_MESSAGE = 4000;
const HISTORY_TURNS = 10;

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
  if (!deck || deck.kind !== "report") return NextResponse.json({ error: "not found" }, { status: 404 });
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
  const logFailure = (error: string, stage: string) =>
    logRun({ orgId: m.org.id, deckId: deck.id, userId: m.user.id, kind: "report", input: { slide: slideIndex, instruction: message, stage }, durationMs: 0, status: "failed", error });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (ev: { type: string } & Record<string, unknown>) => {
        if (abort.signal.aborted) return;
        try { controller.enqueue(encoder.encode(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)); } catch { abort.abort(); }
      };
      send({ type: "turn", messageId: userMessage.id });
      const parser = new ReportStreamParser();
      const newSlides: string[] = [];
      const values: DeckValue[] = [];
      const charts: DeckChart[] = [];
      const rejected: { key: string; reason: string }[] = [];
      let reply = "";
      let failed: string | null = null;

      // Forwards parsed events; returns false when the parser reported an error.
      const forward = (events: ReportEvent[]) => {
        for (const ev of events) {
          if (ev.type === "error") { failed = ev.message; return false; }
          if (ev.type === "data") { values.push(...ev.values); charts.push(...ev.charts); rejected.push(...ev.rejected); send(ev); }
          else if (ev.type === "slide") { newSlides.push(ev.markdown); send({ ...ev, index: slideIndex === null ? ev.index : slideIndex + ev.index }); }
          else { reply = ev.text; send(ev); }
        }
        return true;
      };

      try {
        const chunks = streamReport({
          orgId: m.org.id, deckId: deck.id, userId: m.user.id, theme: deck.theme, lang: deck.lang, page: !deck.departmentId,
          history: completedTurns(stored, HISTORY_TURNS),
          instruction: message, markdown: slideIndex === null ? deck.markdown : slides[slideIndex], data,
          slideIndex, sources, signal: abort.signal,
        });
        // When the loop stops early or the model throws, streamReport logs the run as failed itself.
        let runLogged = false;
        try {
          for await (const chunk of chunks) {
            if (abort.signal.aborted || !forward(parser.push(chunk))) { runLogged = true; break; }
          }
        } catch (e) {
          runLogged = true;
          failed = describeAiError(e);
        }
        if (abort.signal.aborted) return;
        if (!failed) forward(parser.end());
        if (failed) {
          if (!runLogged) await logFailure(failed, "parse");
          send({ type: "error", message: failed });
          return;
        }
        if (abort.signal.aborted) return;
        try {
          const saved = await saveTurn({ deck, org: m.org, userId: m.user.id, instruction: message, slideIndex, slides: newSlides, values, charts, reply, rejected,
            userText: [...stored.filter((s) => s.role === "user").map((s) => s.content), message].join("\n"),
          });
          const title = deck.markdown.trim() ? null : titleFromFirstDraft(deck.title, message, saved.markdown);
          if (title) {
            await db.update(decks).set({ title }).where(eq(decks.id, deck.id));
            revalidatePath("/home");
          }
          send({ type: "done", markdown: saved.markdown, data: saved.data, notices: saved.notices, versionId: saved.versionId });
        } catch (e) {
          const msg = (e as Error).message || "保存失败";
          await logFailure(msg, "save");
          send({ type: "error", message: `没有保存：${msg}` });
        }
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
