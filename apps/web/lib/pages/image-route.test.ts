import { migrated } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { GET as docRoute } from "../../app/api/pages/doc/[token]/route";
import { GET as imageRoute } from "../../app/api/pages/img/[token]/route";
import { db } from "../db";
import { decks, orgs, pageImages, publications, users } from "../db/schema";
import { createPageVersion, publishDeck, revokePublication, type PublishSettings } from "../publish";
import { putObject } from "../storage";
import { pageDocUrl } from "./doc";
import { signImageToken } from "./image-url";

process.env.AUTH_SECRET = "test-secret";
process.env.NEXT_PUBLIC_APP_URL = "https://app.test";

before(migrated);

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const tokenIn = (url: string) => url.slice(url.lastIndexOf("/") + 1);
const get = (route: typeof docRoute, url: string) => route(new Request(url), { params: Promise.resolve({ token: tokenIn(url) }) });
const openImage = (url: string) => get(imageRoute, url);
const imageUrl = (token: string) => `https://app.test/api/pages/img/${token}`;

/** The image addresses in the document at `docUrl`, as the framed page loads them. */
async function imagesIn(docUrl: string): Promise<string[]> {
  const res = await get(docRoute, docUrl);
  assert.equal(res.status, 200);
  return [...(await res.text()).matchAll(/ src="(https:\/\/app\.test\/api\/pages\/img\/[^"]+)"/g)].map((m) => m[1]);
}

async function assertServed(url: string, bytes: string) {
  const res = await openImage(url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(await res.text(), bytes);
}

async function assertGone(url: string) {
  const res = await openImage(url);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "not found" });
}

/** A free page with one stored image, not published yet. */
async function freePage() {
  const [owner] = await db.insert(users).values({ email: `${crypto.randomUUID()}@example.com` }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: crypto.randomUUID() }).returning();
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: owner.id, kind: "page", title: "Hall", lang: "en", theme: "vault", markdown: "" }).returning();
  const addImage = async (bytes: string) => {
    const id = crypto.randomUUID();
    await putObject(id, Buffer.from(bytes), "image/png");
    await db.insert(pageImages).values({ id, orgId: org.id, deckId: deck.id, key: id, mime: "image/png", source: "upload" });
    return id;
  };
  const fresh = async () => (await db.select().from(decks).where(eq(decks.id, deck.id)))[0];
  const save = async (imageId: string) => {
    const now = await fresh();
    await createPageVersion(now, `<!doctype html><title>Hall</title><body><img data-wd-img="${imageId}"></body>`, owner.id, "edit", now.currentVersionId);
  };
  const image = await addImage("first");
  await save(image);
  return {
    deck, image, addImage, save,
    publish: async (settings?: PublishSettings) => publishDeck(await fresh(), org, owner.id, settings),
    revoke: () => revokePublication(deck.id),
    /** Image addresses a reader who has passed the link's gates gets. */
    readerImages: async () => {
      const [pub] = await db.select().from(publications).where(eq(publications.deckId, deck.id));
      return imagesIn(await pageDocUrl(pub.versionId, false, DAY, pub.id));
    },
    studioImages: async () => imagesIn(await pageDocUrl((await fresh()).currentVersionId!, true, HOUR)),
  };
}

const ACCESS: [string, PublishSettings][] = [
  ["open", {}],
  ["password-protected", { password: "open sesame" }],
  ["email-gated", { requireEmail: true }],
  ["not yet expired", { expiresAt: new Date(Date.now() + DAY) }],
];
for (const [name, settings] of ACCESS) {
  test(`a reader's image address works while a ${name} link is live and stops when it is revoked`, async () => {
    const page = await freePage();
    await page.publish(settings);
    const [url] = await page.readerImages();
    await assertServed(url, "first");
    await page.revoke();
    await assertGone(url);
  });
}

test("a reader's image address stops when the link expires", async () => {
  const page = await freePage();
  const pub = await page.publish({ expiresAt: new Date(Date.now() + HOUR) });
  const [url] = await page.readerImages();
  await assertServed(url, "first");
  await db.update(publications).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(publications.id, pub.id));
  await assertGone(url);
});

test("publishing a revoked link again brings its images back", async () => {
  const page = await freePage();
  await page.publish();
  const [before] = await page.readerImages();
  await page.revoke();
  await assertGone(before);
  await page.publish();
  await assertServed(before, "first");
  await assertServed((await page.readerImages())[0], "first");
});

test("a reader with the old page open still gets its images after a new version is published", async () => {
  const page = await freePage();
  await page.publish();
  const [old] = await page.readerImages();
  await page.save(await page.addImage("second"));
  await page.publish();
  await assertServed(old, "first");
  await assertServed((await page.readerImages())[0], "second");
});

test("the studio shows the images before publishing, while published and after the link is revoked", async () => {
  const page = await freePage();
  await assertServed((await page.studioImages())[0], "first");
  await page.publish();
  const [url] = await page.studioImages();
  await assertServed(url, "first");
  await page.revoke();
  await assertServed(url, "first");
  await assertServed((await page.studioImages())[0], "first");
});

test("a reader's image address is refused when its publication no longer exists", async () => {
  const page = await freePage();
  const pub = await page.publish();
  const [url] = await page.readerImages();
  await db.delete(publications).where(eq(publications.id, pub.id));
  await assertGone(url);
});

test("an address issued before tokens named a publication works until it expires, even after a revoke", async () => {
  const page = await freePage();
  await page.publish();
  const legacy = async (exp: number) => {
    const body = Buffer.from(JSON.stringify({ p: "img", id: page.image, exp })).toString("base64url");
    const key = await crypto.subtle.importKey("raw", Buffer.from("test-secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return imageUrl(`${body}.${Buffer.from(await crypto.subtle.sign("HMAC", key, Buffer.from(body))).toString("base64url")}`);
  };
  await page.revoke();
  await assertServed(await legacy(Date.now() + HOUR), "first");
  await assertGone(await legacy(Date.now() - 1000));
});

test("expired and altered tokens are refused while the link is live", async () => {
  const page = await freePage();
  const pub = await page.publish();
  await assertGone(imageUrl(await signImageToken(page.image, Date.now() - 1000, pub.id)));

  const [body, sig] = tokenIn((await page.readerImages())[0]).split(".");
  const claim = JSON.parse(Buffer.from(body, "base64url").toString());
  assert.equal(claim.pub, pub.id);
  const altered = (change: object) => `${Buffer.from(JSON.stringify({ ...claim, ...change })).toString("base64url")}.${sig}`;
  for (const token of [altered({ pub: undefined }), altered({ pub: "other" }), altered({ exp: claim.exp + DAY }), altered({ id: "other" }), body, `${body}.`, "nope"]) {
    await assertGone(imageUrl(token));
  }
});
