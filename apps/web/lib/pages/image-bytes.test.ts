import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { checkImage, MAX_IMAGE_BYTES, rasterMime, readImageUrl } from "./image-bytes";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGM4AQAAygDJmcpdfgAAAABJRU5ErkJggg==";
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64");

test("only raster image types are accepted", () => {
  for (const t of ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "IMAGE/PNG", "image/jpeg; charset=binary"]) assert.ok(rasterMime(t), t);
  for (const t of ["image/svg+xml", "image/svg", "text/html", "application/xml", "image/x-icon", "", null, undefined]) assert.equal(rasterMime(t), null, String(t));
});

test("checkImage refuses svg, empty and oversized images", () => {
  const one = new Uint8Array([1]);
  assert.deepEqual(checkImage({ data: one, mime: "image/png" }), { data: one, mime: "image/png" });
  assert.throws(() => checkImage({ data: one, mime: "image/svg+xml" }));
  assert.throws(() => checkImage({ data: new Uint8Array(), mime: "image/png" }));
  assert.throws(() => checkImage({ data: new Uint8Array(MAX_IMAGE_BYTES + 1), mime: "image/png" }));
});

test("a png data URL is decoded", async () => {
  const img = await readImageUrl(`data:image/png;base64,${PNG}`);
  assert.equal(img.mime, "image/png");
  assert.deepEqual(Buffer.from(img.data), Buffer.from(PNG, "base64"));
});

test("an svg data URL from the model is refused", async () => {
  await assert.rejects(readImageUrl(`data:image/svg+xml;base64,${SVG}`));
});

test("an empty or oversized data URL is refused", async () => {
  await assert.rejects(readImageUrl("data:image/png;base64,"));
  await assert.rejects(readImageUrl(`data:image/png;base64,${Buffer.alloc(MAX_IMAGE_BYTES + 1).toString("base64")}`));
});

test("a URL that is not http(s) is not fetched", async () => {
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "nonsense"]) await assert.rejects(readImageUrl(url), url);
});

/** A local server stands in for the image host: 127.0.0.1 counts as public here, 127.0.0.2 as private. */
async function withSite(handler: http.RequestListener, run: (origin: string) => Promise<void>) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); } finally { server.close(); }
}
const local = { isPublic: (ip: string) => ip === "127.0.0.1" };

test("a fetched png is returned; a fetched svg is refused", async () => {
  await withSite((req, res) => {
    if (req.url === "/a.png") { res.writeHead(200, { "content-type": "image/png" }); res.end(Buffer.from(PNG, "base64")); return; }
    res.writeHead(200, { "content-type": "image/svg+xml" }); res.end(Buffer.from(SVG, "base64"));
  }, async (origin) => {
    const img = await readImageUrl(`${origin}/a.png`, local);
    assert.equal(img.mime, "image/png");
    assert.equal(img.data.byteLength, Buffer.from(PNG, "base64").byteLength);
    await assert.rejects(readImageUrl(`${origin}/a.svg`, local));
  });
});

test("a redirect to a private address is not followed", async () => {
  await withSite((_req, res) => { res.writeHead(302, { location: "http://127.0.0.2/secret.png" }); res.end(); }, async (origin) => {
    await assert.rejects(readImageUrl(`${origin}/a.png`, local));
  });
});
