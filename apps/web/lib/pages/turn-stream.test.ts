import test from "node:test";
import assert from "node:assert/strict";
import { turnResponse } from "./turn-stream";

const step = () => new Promise((r) => setTimeout(r, 5));

test("a reader that stays gets every event, then the end", async () => {
  const res = turnResponse(async (send) => { send({ type: "turn", messageId: "m1" }); await step(); send({ type: "done", notices: [], versionId: "v1", receipt: null }); }, () => {});
  assert.equal(await res.text(), 'event: turn\ndata: {"type":"turn","messageId":"m1"}\n\nevent: done\ndata: {"type":"done","notices":[],"versionId":"v1","receipt":null}\n\n');
});

test("a turn goes on to its end after the reader leaves, and is kept alive until then", async () => {
  let saved = false;
  let work: Promise<void> | undefined;
  const res = turnResponse(async (send) => {
    send({ type: "turn", messageId: "m1" });
    await step();
    send({ type: "saving" });
    await step();
    saved = true;
    send({ type: "done", notices: [], versionId: "v1", receipt: null });
  }, (w) => { work = w; });
  const reader = res.body!.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(saved, false);
  await work;
  assert.equal(saved, true);
});

test("a turn that throws still ends the answer", async () => {
  const error = console.error;
  console.error = () => {};
  try {
    const res = turnResponse(async (send) => { send({ type: "turn", messageId: "m1" }); throw new Error("boom"); }, () => {});
    assert.match(await res.text(), /event: turn/);
  } finally {
    console.error = error;
  }
});
