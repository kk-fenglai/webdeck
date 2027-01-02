import { after } from "next/server";
import { logFailure } from "@/lib/errors";
import type { Message } from "@/lib/i18n/errors";
import type { Receipt } from "@/lib/receipt";
import type { TurnEvent } from "@/lib/slides/run-turn";
import type { DeckData } from "../../../../packages/deck/src/data";
import type { PageEvent } from "./run-page-turn";

/** What a turn of either kind of page sends. */
type TurnStreamEvent = PageEvent | TurnEvent
  | { type: "turn"; messageId: string; token?: string }
  | { type: "done"; markdown: string; mark: string; data: DeckData; notices: string[]; versionId: string; receipt: Receipt | null; images?: Record<string, string> }
  | { type: "answered" }
  | { type: "stopped" }
  | { type: "error"; message: Message };

/**
 * Answers a chat request with the turn's events as server-sent events. The turn belongs to the page, not to the
 * connection: when the reader reloads or loses the network, `run` goes on to its end and its later events go nowhere.
 * `keepAlive` holds the request open for it on a serverless host.
 */
export function turnResponse(run: (send: (ev: TurnStreamEvent) => void) => Promise<void>, keepAlive: (work: Promise<void>) => void = after): Response {
  const encoder = new TextEncoder();
  let reader: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { reader = controller; },
    cancel() { reader = null; },
  });
  const send = (ev: TurnStreamEvent) => {
    try { reader?.enqueue(encoder.encode(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)); } catch { reader = null; }
  };
  keepAlive(run(send)
    .catch((e) => logFailure("chat turn", e))
    .finally(() => { try { reader?.close(); } catch { /* the reader left at this moment */ } }));
  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" },
  });
}
