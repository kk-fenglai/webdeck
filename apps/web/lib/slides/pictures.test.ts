import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { pictureLoader } from "./pictures";

const server = async (answer: Parameters<typeof createServer>[1]) => {
  const s = createServer(answer);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => { s.closeAllConnections(); s.close(); } };
};

test("an address inside the server's network is not fetched for a picture", async () => {
  let asked = 0;
  const s = await server((_, res) => { asked++; res.end("secret"); });
  try {
    assert.equal(await pictureLoader()(`${s.url}/a.png`), null);
    assert.equal(asked, 0);
  } finally { s.close(); }
});

test("a public picture comes with its type; a missing one is null", async () => {
  const s = await server((req, res) => { res.writeHead(req.url === "/a.png" ? 200 : 404, { "content-type": "image/png" }); res.end("png"); });
  try {
    const load = pictureLoader({ isPublic: () => true });
    const got = await load(`${s.url}/a.png`);
    assert.deepEqual([Buffer.from(got!.data).toString(), got!.type], ["png", "image/png"]);
    assert.equal(await load(`${s.url}/b.png`), null);
  } finally { s.close(); }
});

test("pictures that never arrive share one time limit", async () => {
  const s = await server(() => {});
  try {
    const load = pictureLoader({ isPublic: () => true, timeoutMs: 200 });
    const started = Date.now();
    assert.deepEqual(await Promise.all(Array.from({ length: 30 }, (_, i) => load(`${s.url}/${i}.png`))), Array(30).fill(null));
    assert.ok(Date.now() - started < 1500);
  } finally { s.close(); }
});

test("the time limit starts with the first picture asked for, however long the browser took to start", async () => {
  const s = await server((_, res) => res.end("png"));
  try {
    const load = pictureLoader({ isPublic: () => true, timeoutMs: 2000 });
    await new Promise((r) => setTimeout(r, 2100));
    assert.equal(Buffer.from((await load(`${s.url}/a.png`))!.data).toString(), "png");
  } finally { s.close(); }
});
