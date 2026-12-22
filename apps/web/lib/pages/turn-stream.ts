import { after } from "next/server";
import { failureLog } from "@/lib/errors";

type TurnStreamEvent = { type: string } & Record<string, unknown>;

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
    .catch((e) => console.error("[webdeck] chat turn", failureLog(e)))
    .finally(() => { try { reader?.close(); } catch { /* the reader left at this moment */ } }));
  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" },
  });
}
