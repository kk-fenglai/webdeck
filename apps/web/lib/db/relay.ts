// The database of the tests, spoken to as any Postgres is: over connections, with the drivers the server uses. PGlite runs
// one session, so a connection that is in a transaction has it to itself, and the others wait as they would at a lock.
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { Duplex } from "node:stream";
import type { PGlite } from "@electric-sql/pglite";

/** How a connection stops working. `on` is the statement it happens at, which the database still runs; without it that is while the connection is being opened. */
export type Fault = { how: "silent" | "halfway" | "cut"; on?: RegExp };
export type Relay = {
  fault: Fault | null;
  /** Runs right before a statement like `on` reaches the database, on connections of its own. */
  meanwhile: { on: RegExp; run: () => Promise<unknown> } | null;
  /** What each connection asked for as it was opened. */
  opened: Record<string, string>[];
  /** Connections there are now. */
  open: number;
};
/** The statements a transaction begins and ends with, as a driver sends them. */
export const BEGIN = /(?<![a-z])begin *\0/, COMMIT = /(?<![a-z])commit\0/;

const message = (type: string, body: Buffer) => { const head = Buffer.alloc(5); head.write(type, "latin1"); head.writeInt32BE(body.length + 4, 1); return Buffer.concat([head, body]); };
const int = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
/** The last byte of an answer says whether a transaction is open. */
const IDLE = "I".charCodeAt(0);
const READY = message("Z", Buffer.from([IDLE]));
const ROLLBACK = message("Q", Buffer.from("rollback\0"));

export function relayTo(pg: PGlite): Relay & { serve(line: Duplex): void } {
  let turn: Promise<unknown> = Promise.resolve();
  const relay: ReturnType<typeof relayTo> = {
    fault: null, meanwhile: null, opened: [], open: 0,
    serve(line: Duplex) {
      let input = Buffer.alloc(0), batch: Buffer[] = [], started = false, quiet = false, closed = false;
      let mine: (() => void) | undefined;
      let work: Promise<unknown> = Promise.resolve();
      relay.open++;
      const run = async (asked: Buffer) => {
        const text = asked.toString("latin1");
        if (relay.meanwhile?.on.test(text)) await relay.meanwhile.run();
        await pg.waitReady;
        if (closed) return;
        if (!mine) {
          const before = turn;
          turn = new Promise<void>((done) => { mine = done; });
          await before;
        }
        // whoever stopped waiting while others had their turn never gets to ask
        if (!closed) {
          const answer = Buffer.from(await pg.execProtocolRaw(asked)), fault = relay.fault;
          const hit = fault?.on?.test(text) ? fault.how : undefined;
          if (hit === "cut") line.destroy();
          else if (!quiet) line.write(hit ? answer.subarray(0, hit === "silent" ? 0 : Math.ceil(answer.length / 2)) : answer);
          quiet ||= !!hit;
          if (answer.at(-1) !== IDLE) return;
        }
        mine?.();
        mine = undefined;
      };
      line.on("error", () => {}).on("close", () => {
        closed = true;
        relay.open--;
        work = work.then(async () => { if (!mine) return; await pg.execProtocolRaw(ROLLBACK); mine(); mine = undefined; });
      }).on("data", (data: Buffer) => {
        input = Buffer.concat([input, data]);
        for (;;) {
          const at = started ? 1 : 0;
          if (input.length < at + 4 || input.length < at + input.readInt32BE(at)) return;
          const whole = input.subarray(0, at + input.readInt32BE(at)), type = started ? String.fromCharCode(whole[0]) : "";
          input = input.subarray(whole.length);
          if (!started) {
            started = true;
            const words = whole.subarray(8).toString().split("\0");
            relay.opened.push(Object.fromEntries(words.flatMap((w, i) => (i % 2 || !w ? [] : [[w, words[i + 1]]]))));
            if (relay.fault?.how === "cut" && !relay.fault.on) return void line.destroy();
            quiet = !!relay.fault && !relay.fault.on;
            if (!quiet) line.write(message("R", int(3)));
          } else if (type === "p") {
            if (!quiet) line.write(Buffer.concat([message("R", int(0)), READY]));
          } else if (type === "X") line.end();
          else {
            batch.push(whole);
            if (type !== "S" && type !== "Q") continue;
            const asked = Buffer.concat(batch);
            batch = [];
            work = work.then(() => run(asked));
          }
        }
      });
    },
  };
  return relay;
}

/** The bytes in a WebSocket that a browser's or Node's client opened, as Neon's driver does. */
export function overWebSocket(req: IncomingMessage, socket: Duplex): Duplex {
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")}\r\n\r\n`);
  const MOST = 60_000;
  const line = new Duplex({
    read() {},
    write(data: Buffer, _, done) {
      for (let at = 0; at < data.length; at += MOST) {
        const part = data.subarray(at, at + MOST), n = part.length;
        socket.write(Buffer.concat([n < 126 ? Buffer.from([0x82, n]) : Buffer.from([0x82, 126, n >> 8, n & 255]), part]));
      }
      done();
    },
    final(done) { socket.end(); done(); },
    destroy(e, done) { socket.destroy(); done(e); },
  });
  let input = Buffer.alloc(0);
  socket.on("error", () => {}).on("close", () => line.destroy()).on("data", (data: Buffer) => {
    input = Buffer.concat([input, data]);
    for (;;) {
      if (input.length < 2) return;
      const short = input[1] & 127, head = short < 126 ? 2 : short === 126 ? 4 : 10;
      if (input.length < head + 4) return;
      const length = short < 126 ? short : short === 126 ? input.readUInt16BE(2) : Number(input.readBigUInt64BE(2)), end = head + 4 + length;
      if (input.length < end) return;
      const mask = input.subarray(head, head + 4), body = Buffer.from(input.subarray(head + 4, end)).map((b, i) => b ^ mask[i & 3]);
      if ((input[0] & 15) === 8) return void socket.end(Buffer.from([0x88, 0]));
      line.push(Buffer.from(body));
      input = input.subarray(end);
    }
  });
  return line;
}
