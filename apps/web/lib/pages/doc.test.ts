import test from "node:test";
import assert from "node:assert/strict";
import { imageTokenExp, pageDocUrl, serveDoc, servedPage, servesVersion, type DocLoader } from "./doc";
import { pageCsp } from "./frame";
import { signDocToken } from "./image-url";
import { verifyDocToken, verifyImageToken } from "./image-url";

process.env.AUTH_SECRET = "test-secret";
process.env.NEXT_PUBLIC_APP_URL = "https://app.test";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const srcs = (html: string) => Object.fromEntries([...html.matchAll(/<img data-wd-img="([^"]+)"[^>]*?(?: src="([^"]*)")?>/g)].map((m) => [m[1], m[2] ?? null]));
const tokenOf = (url: string) => url.replace("https://app.test/api/pages/img/", "");

const ai = (id: string) => ({ id, source: "ai" as const });
const upload = (id: string) => ({ id, source: "upload" as const });

test("only images stored for this deck get a signed src", async () => {
  const html = `<body><img data-wd-img="mine"><img data-wd-img="theirs" src="https://evil.test/x.png"></body>`;
  const out = await servedPage(html, [upload("mine")], { badges: false, exp: Date.now() + HOUR });
  const s = srcs(out);
  assert.ok(s.mine?.startsWith("https://app.test/api/pages/img/"));
  assert.equal((await verifyImageToken(tokenOf(s.mine!)))?.id, "mine");
  assert.equal(s.theirs, null);
  assert.doesNotMatch(out, /evil\.test/);
});

test("image tokens expire on a fixed boundary, never after the document token", async () => {
  const MIN15 = 15 * 60_000;
  const now = Date.UTC(2026, 11, 12, 10, 7, 30);
  assert.equal(imageTokenExp(now + HOUR, now), Date.UTC(2026, 11, 12, 11, 0));
  assert.equal(imageTokenExp(now + 7 * DAY, now), Date.UTC(2026, 11, 13, 10, 0), "and within 24 hours");
  assert.equal(imageTokenExp(now + 60_000, now), now + 60_000, "a document about to expire keeps its own expiry");
  for (const [docTtl, n] of [[HOUR, now], [DAY, now + 5 * 60_000]] as const) {
    const exp = imageTokenExp(n + docTtl, n);
    assert.ok(exp <= n + docTtl && exp > n + docTtl - MIN15, `${docTtl}`);
  }
});

test("two loads in the same window sign the same image URL, so the browser cache is reused", async () => {
  const t0 = Date.UTC(2026, 11, 12, 10, 1);
  for (const pub of [undefined, "pub-1"]) {
    const load = (now: number) => servedPage(`<img data-wd-img="a">`, [upload("a")], { badges: false, exp: now + DAY, pub, now }).then((h) => srcs(h).a);
    assert.equal(await load(t0), await load(t0 + 9 * 60_000));
    assert.notEqual(await load(t0), await load(t0 + 20 * 60_000));
  }
});

test("an image token expires with its window", async () => {
  const now = Date.now();
  const t = tokenOf(srcs(await servedPage(`<img data-wd-img="a">`, [upload("a")], { badges: false, exp: now + HOUR, now })).a!);
  const exp = imageTokenExp(now + HOUR, now);
  assert.deepEqual(await verifyImageToken(t, exp - 1000), { id: "a", exp });
  assert.equal(await verifyImageToken(t, exp + 1), null);
});

test("badges follow the document token and the stored source, not the page's markup", async () => {
  const html = `<img data-wd-img="a"><img data-wd-img="u" data-wd-ai>`;
  const on = await servedPage(html, [ai("a"), upload("u")], { badges: true, exp: Date.now() + HOUR });
  assert.equal((on.match(/<span data-wd-badge/g) ?? []).length, 1);
  assert.match(on, /<span data-wd-badge[^>]*><img data-wd-img="a"/);
  assert.doesNotMatch(await servedPage(html, [ai("a")], { badges: false, exp: Date.now() + HOUR }), /data-wd-badge/);
});

test("the badge label follows the token language", async () => {
  const html = `<img data-wd-img="a">`;
  assert.match(await servedPage(html, [ai("a")], { badges: true, lang: "en", exp: Date.now() + HOUR }), /content:"AI generated"/);
  assert.match(await servedPage(html, [ai("a")], { badges: true, lang: "zh", exp: Date.now() + HOUR }), /content:"AI 生成"/);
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
  ownedImages: async () => [upload("a")],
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

test("a reader's document has no prompts, ids or comments, and the studio's is unchanged", async () => {
  const html = `<!doctype html><html><head><title>T</title><style>img[data-wd-gen]{background:#eee}/* <!-- css --> */</style></head><body><!-- for the AI: file-9 --><img data-wd-gen="a > secret &quot;prompt&quot;" data-wd-aspect="4:3" alt="Our hall"><img DATA-WD-FILE='file-1' alt="Logo"><img alt="Team" data-wd-img="a"><img data-wd-img="other-deck"><p title="<!-- kept -->">1 &lt;!-- 2</p><script>var s = "<!-- kept -->"</script><pre>&lt;!-- code --&gt;</pre></body></html>`;
  const load = { ...loader(), version: async () => ({ html, deckId: "deck-1" }) };
  const reader = await (await serveDoc(await signDocToken("ver-1", false, HOUR, "pub-1"), load)).text();
  for (const s of ["secret", "file-1", "file-9", "other-deck", '"a"']) assert.ok(!reader.includes(s), s);
  for (const s of [
    '<body><img data-wd-gen="" data-wd-aspect="4:3" alt="Our hall"><img data-wd-file="" alt="Logo"><img alt="Team" data-wd-img="" src="https://app.test/api/pages/img/',
    '<p title="<!-- kept -->">1 &lt;!-- 2</p><script>var s = "<!-- kept -->"</script><pre>&lt;!-- code --&gt;</pre>', "/* <!-- css --> */",
  ]) assert.ok(reader.includes(s), s);
  const studio = await (await serveDoc(await signDocToken("ver-1", true, HOUR), load)).text();
  for (const s of ['data-wd-gen="a > secret &quot;prompt&quot;"', "DATA-WD-FILE='file-1'", "<!-- for the AI: file-9 -->", 'data-wd-img="a"']) assert.ok(studio.includes(s), s);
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
