import test from "node:test";
import assert from "node:assert/strict";
import { pageDocUrl, serveDoc, servedPage, servesVersion, type DocLoader } from "./doc";
import { pageCsp } from "./frame";
import { signDocToken } from "./image-url";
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

test("the badge label follows the token language", async () => {
  const html = `<img data-wd-img="a" data-wd-ai>`;
  assert.match(await servedPage(html, new Set(["a"]), { badges: true, lang: "en", exp: Date.now() + HOUR }), /content:"AI generated"/);
  assert.match(await servedPage(html, new Set(["a"]), { badges: true, lang: "zh", exp: Date.now() + HOUR }), /content:"AI 生成"/);
});

test("pageDocUrl points at the doc route on the app origin with a token for that version", async () => {
  const url = await pageDocUrl("ver-1", true, HOUR);
  assert.ok(url.startsWith("https://app.test/api/pages/doc/"));
  const claim = await verifyDocToken(url.slice("https://app.test/api/pages/doc/".length));
  assert.equal(claim?.versionId, "ver-1");
  assert.equal(claim?.badges, true);
});

type Pub = { revokedAt: Date | null; expiresAt: Date | null; versionId: string };
const live: Pub = { revokedAt: null, expiresAt: null, versionId: "ver-1" };

test("a publication serves only its live, unexpired version", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  assert.equal(servesVersion(live, "ver-1", now), true);
  assert.equal(servesVersion({ ...live, expiresAt: new Date("2026-12-13T00:00:00Z") }, "ver-1", now), true);
  assert.equal(servesVersion({ ...live, revokedAt: new Date("2026-12-11T00:00:00Z") }, "ver-1", now), false);
  assert.equal(servesVersion({ ...live, expiresAt: new Date("2026-12-11T00:00:00Z") }, "ver-1", now), false);
  assert.equal(servesVersion(live, "ver-0", now), false);
  assert.equal(servesVersion(null, "ver-1", now), false);
});

const loader = (pub: Pub | null = live): DocLoader => ({
  version: async (id) => (id === "ver-1" ? { html: `<body><img data-wd-img="a"></body>`, deckId: "deck-1" } : null),
  publication: async (id) => (id === "pub-1" ? pub : null),
  ownedImages: async () => ["a"],
});

const assertPageHeaders = (res: Response) => {
  assert.equal(res.headers.get("content-security-policy"), pageCsp("https://app.test"));
  assert.equal(res.headers.get("x-robots-tag"), "noindex");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
};

test("a bad token gets 404 with the page headers", async () => {
  for (const token of ["", "nope", await signDocToken("ver-1", false, -1)]) {
    const res = await serveDoc(token, loader());
    assert.equal(res.status, 404, token);
    assertPageHeaders(res);
  }
});

test("a reader token stops working once its publication is revoked or moves on", async () => {
  const token = await signDocToken("ver-1", false, HOUR, "pub-1");
  const ok = await serveDoc(token, loader());
  assert.equal(ok.status, 200);
  assertPageHeaders(ok);
  assert.match(await ok.text(), /api\/pages\/img\//);
  for (const pub of [{ ...live, revokedAt: new Date() }, { ...live, versionId: "ver-2" }, null]) {
    const res = await serveDoc(token, loader(pub));
    assert.equal(res.status, 404);
    assertPageHeaders(res);
  }
});

test("a preview token needs no publication", async () => {
  const res = await serveDoc(await signDocToken("ver-1", true, HOUR), loader(null));
  assert.equal(res.status, 200);
});

test("a loader failure still answers with the page headers", async () => {
  const res = await serveDoc(await signDocToken("ver-1", true, HOUR), { ...loader(), version: async () => { throw new Error("db down"); } });
  assert.equal(res.status, 500);
  assertPageHeaders(res);
});
