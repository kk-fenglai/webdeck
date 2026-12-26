// The program that reads one uploaded file in a process of its own. apart.ts starts it, sends the file and takes the
// answer. scripts/build-reader.mjs makes one file of it, because the process may open nothing else.
import { framesOf, readyFrame, type Outcome } from "./answer";
import { extractContent } from "./text";
import { OverLimit, UnreadableFile, type ZipLimits } from "./sniff";

/** What stands on the first line, before the bytes of the file. `name` is made up, with the extension of the real one. */
export type Order = { name: string; bytes: number; limits: ZipLimits };

async function receive(): Promise<{ order: Order; data: Uint8Array }> {
  let head = Buffer.alloc(0);
  let order: Order | null = null;
  let data = new Uint8Array(0);
  let at = 0;
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    let body = chunk;
    if (!order) {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\n");
      if (end < 0) continue;
      order = JSON.parse(head.toString("utf8", 0, end)) as Order;
      data = new Uint8Array(order.bytes);
      body = head.subarray(end + 1);
    }
    data.set(body, at);
    at += body.length;
  }
  if (!order || at !== order.bytes) throw new Error("the file did not arrive whole");
  return { order, data };
}

async function read(): Promise<Outcome> {
  const { order, data } = await receive();
  try {
    return { content: await extractContent(data, order.name, order.limits) };
  } catch (e) {
    if (e instanceof OverLimit) return { over: e.over };
    if (!(e instanceof UnreadableFile)) throw e;
    return e.said.code === "file.unsupported" || e.said.code === "file.unknownFormat" ? { unsupported: true } : { refused: e.said };
  }
}

// before anything of the file is touched: from here on, what goes wrong is about the file
for (const part of readyFrame()) process.stdout.write(part);
read().then(async (outcome) => {
  for (const part of framesOf(outcome)) if (!process.stdout.write(part)) await new Promise((go) => process.stdout.once("drain", go));
});
