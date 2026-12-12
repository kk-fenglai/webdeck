import test from "node:test";
import assert from "node:assert/strict";
import { pageDocUrl, servedPage } from "./doc";
import { verifyDocToken, verifyImageToken } from "./image-url";

process.env.AUTH_SECRET = "test-secret";
process.env.NEXT_PUBLIC_APP_URL = "https://app.test";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const srcs = (html: string) => Object.fromEntries([...html.matchAll(/<img data-wd-img="([^"]+)"[^>]*?(?: src="([^"]*)")?>/g)].map((m) => [m[1], m[2] ?? null]));
const tokenOf = (url: string) => url.replace("https://app.test/api/pages/img/", "");

test("only images stored for this deck get a signed src", async () => {
  const html = `<body><img data-wd-img="mine"><img data-wd-img="theirs" src="https://evil.test/x.png"></body>`;
  const out = await servedPage(html, new Set(["mine"]), { badges: false, exp: Date.now() + HOUR });
  const s = srcs(out);
  assert.ok(s.mine?.startsWith("https://app.test/api/pages/img/"));
  assert.equal(await verifyImageToken(tokenOf(s.mine!)), "mine");
  assert.equal(s.theirs, null);
  assert.doesNotMatch(out, /evil\.test/);
});

test("image tokens expire with the document token", async () => {
  const now = Date.now();
  const out = await servedPage(`<img data-wd-img="a">`, new Set(["a"]), { badges: false, exp: now + HOUR, now });
  const t = tokenOf(srcs(out).a!);
  assert.equal(await verifyImageToken(t, now + HOUR - 1000), "a");
  assert.equal(await verifyImageToken(t, now + HOUR + 1000), null);
});

test("image tokens never outlive 24 hours", async () => {
  const now = Date.now();
  const out = await servedPage(`<img data-wd-img="a">`, new Set(["a"]), { badges: false, exp: now + 7 * DAY, now });
  assert.equal(await verifyImageToken(tokenOf(srcs(out).a!), now + DAY + 1000), null);
});

test("badges follow the document token", async () => {
  const html = `<img data-wd-img="a" data-wd-ai>`;
  assert.match(await servedPage(html, new Set(["a"]), { badges: true, exp: Date.now() + HOUR }), /data-wd-badge/);
  assert.doesNotMatch(await servedPage(html, new Set(["a"]), { badges: false, exp: Date.now() + HOUR }), /data-wd-badge/);
});

test("pageDocUrl points at the doc route on the app origin with a token for that version", async () => {
  const url = await pageDocUrl("ver-1", true, HOUR);
  assert.ok(url.startsWith("https://app.test/api/pages/doc/"));
  const claim = await verifyDocToken(url.slice("https://app.test/api/pages/doc/".length));
  assert.equal(claim?.versionId, "ver-1");
  assert.equal(claim?.badges, true);
});
