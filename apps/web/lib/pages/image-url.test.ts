import test from "node:test";
import assert from "node:assert/strict";
import { signDocToken, signImageToken, verifyDocToken, verifyImageToken } from "./image-url";

process.env.AUTH_SECRET = "test-secret";

const HOUR = 60 * 60_000;

test("a doc token carries the badge language and rejects an unknown one", async () => {
  assert.equal((await verifyDocToken(await signDocToken("ver-1", true, HOUR, undefined, "en")))?.lang, "en");
  assert.equal((await verifyDocToken(await signDocToken("ver-1", true, HOUR, undefined, "zh")))?.lang, "zh");
  assert.equal((await verifyDocToken(await signDocToken("ver-1", false, HOUR)))?.lang, undefined);
  assert.equal(await verifyDocToken(await signDocToken("ver-1", true, HOUR, undefined, "fr" as never)), null);
  assert.equal(await verifyDocToken(await signDocToken("ver-1", true, HOUR, undefined, '"}x' as never)), null);
});

test("a fresh token names its image", async () => {
  const t = await signImageToken("img-1", Date.now() + HOUR);
  assert.equal((await verifyImageToken(t))?.id, "img-1");
});

test("the token is safe in a URL path segment", async () => {
  const t = await signImageToken("图片/1?x=\"y\"", Date.now() + HOUR);
  assert.match(t, /^[A-Za-z0-9_.-]+$/);
  assert.equal((await verifyImageToken(t))?.id, "图片/1?x=\"y\"");
});

test("an expired token is refused", async () => {
  const t = await signImageToken("img-1", Date.now() + HOUR);
  assert.equal(await verifyImageToken(t, Date.now() + HOUR + 1), null);
});

test("a token with another image id swapped in is refused", async () => {
  const t = await signImageToken("img-1", Date.now() + HOUR);
  const other = await signImageToken("img-2", Date.now() + HOUR);
  const forged = `${other.split(".")[0]}.${t.split(".")[1]}`;
  assert.equal(await verifyImageToken(forged), null);
});

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

test("a token with a changed signature is refused, even when only unused trailing bits change", async () => {
  const t = await signImageToken("img-1", Date.now() + HOUR);
  const flip = (c: string, bit: number) => B64URL[B64URL.indexOf(c) ^ bit];
  assert.equal(await verifyImageToken(t.slice(0, -1) + flip(t.at(-1)!, 1)), null);
  assert.equal(await verifyImageToken(t.slice(0, -1) + flip(t.at(-1)!, 32)), null);
});

test("a token signed with another secret is refused", async () => {
  process.env.AUTH_SECRET = "other-secret";
  const t = await signImageToken("img-1", Date.now() + HOUR);
  process.env.AUTH_SECRET = "test-secret";
  assert.equal(await verifyImageToken(t), null);
});

test("malformed tokens are refused without throwing", async () => {
  for (const t of ["", ".", "abc", "abc.def", "a.b.c", "%%%.%%%"]) assert.equal(await verifyImageToken(t), null, t);
});

test("a doc token names its version and badge mode", async () => {
  const t = await signDocToken("ver-1", true, HOUR);
  assert.match(t, /^[A-Za-z0-9_.-]+$/);
  const claim = await verifyDocToken(t);
  assert.equal(claim?.versionId, "ver-1");
  assert.equal(claim?.badges, true);
  assert.ok(claim!.exp > Date.now() && claim!.exp <= Date.now() + HOUR);
  assert.equal((await verifyDocToken(await signDocToken("ver-1", false, HOUR)))?.badges, false);
});

test("an expired doc token is refused", async () => {
  const t = await signDocToken("ver-1", false, HOUR);
  assert.equal(await verifyDocToken(t, Date.now() + HOUR + 1), null);
});

test("a doc token with a changed body is refused", async () => {
  const t = await signDocToken("ver-1", false, HOUR);
  const other = await signDocToken("ver-1", true, HOUR);
  assert.equal(await verifyDocToken(`${other.split(".")[0]}.${t.split(".")[1]}`), null);
});

test("an image token never opens a document and a doc token never opens an image", async () => {
  assert.equal(await verifyDocToken(await signImageToken("ver-1", Date.now() + HOUR)), null);
  assert.equal(await verifyImageToken(await signDocToken("img-1", false, HOUR)), null);
});

test("malformed doc tokens are refused without throwing", async () => {
  for (const t of ["", ".", "abc", "abc.def", "a.b.c", "%%%.%%%"]) assert.equal(await verifyDocToken(t), null, t);
});

test("a reader doc token carries its publication; a preview token has none", async () => {
  assert.equal((await verifyDocToken(await signDocToken("ver-1", false, HOUR, "pub-1")))?.pub, "pub-1");
  assert.equal((await verifyDocToken(await signDocToken("ver-1", true, HOUR)))?.pub, undefined);
});
