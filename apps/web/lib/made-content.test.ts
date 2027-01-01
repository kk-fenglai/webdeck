// What people put in slides and files reaches a browser without the viewer's account. The real routes answer a signed-in
// admin, from a real database, with content that would leave a mark if it ran as Allpage's own page.
import "next/dist/server/node-environment-baseline";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { decodeEntities } from "@webdeck/deck";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import { db } from "./db";
import { decks, deckTranslations, knowledgeFiles, members, orgs, publications, users } from "./db/schema";
import { SOURCE_KEPT } from "./slides/translations";
import { createPageVersion, publishDeck } from "./publish";
import { putObject } from "./storage";

process.env.AUTH_SECRET = "only-for-this-test";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
delete process.env.AUTH_URL;

const MARK = "<script>document.title='MARK'</script>";
let cookie: string, slug: string, deckId: string;
let link: typeof import("../app/p/[slug]/route"), preview: typeof import("../app/api/decks/[id]/preview/route"), cover: typeof import("../app/api/projects/[id]/cover/route"), files: typeof import("../app/api/files/[id]/route");

before(async () => {
  await migrated();
  [link, preview, cover, files] = await Promise.all([import("../app/p/[slug]/route"), import("../app/api/decks/[id]/preview/route"), import("../app/api/projects/[id]/cover/route"), import("../app/api/files/[id]/route")]);
  await db.insert(users).values({ id: "admin", email: "admin@example.com" });
  const [org] = await db.insert(orgs).values({ id: "org", name: "Org", slug: "org" }).returning();
  await db.insert(members).values({ orgId: "org", userId: "admin", role: "admin" });
  const [deck] = await db.insert(decks).values({ orgId: "org", ownerId: "admin", kind: "slides", title: 'A "title" & more', lang: "en", theme: "vault", markdown: `# The offer for your stores\n\n${MARK}\n\n---\n\n## Second` }).returning();
  await db.insert(deckTranslations).values({ deckId: deck.id, sourceMarkdown: deck.markdown, sourceVersionId: SOURCE_KEPT, lang: "de", markdown: `# Das Angebot für Ihre Filialen\n\n${MARK}` });
  deckId = deck.id;
  slug = (await publishDeck(deck, org, "admin")).slug;
  cookie = await encode({ token: { sub: "admin" }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
});

/** What a route answers the signed-in user (admin by default). */
async function get<P>(route: { GET(req: NextRequest, ctx: { params: Promise<P> }): Promise<Response> }, path: string, params: P, sessionCookie = cookie): Promise<Response> {
  const headers = new Headers({ host: "localhost:3000", "x-forwarded-proto": "http", cookie: `authjs.session-token=${sessionCookie}` });
  const cookies = new ResponseCookies(new Headers());
  cookies.set("authjs.session-token", sessionCookie);
  const request = { type: "request", phase: "action", headers, cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
  return workAsyncStorage.run({ route: path, incrementalCache: {} } as never, () => workUnitAsyncStorage.run(request as never, () => route.GET(new NextRequest(`http://localhost:3000${path}`, { headers }), { params: Promise.resolve(params) })));
}

/** The answer runs nothing in Allpage's origin: it is sandboxed by its own header, without a way back to the origin. */
function assertSandboxed(res: Response) {
  const csp = res.headers.get("content-security-policy") ?? "";
  assert.match(csp, /(^|; )sandbox allow-scripts/);
  assert.doesNotMatch(csp, /allow-same-origin/);
}

for (const [name, path] of [["the page", ""], ["a translation", "?lang=de"]]) test(`a public link keeps ${name} in a sandboxed frame`, async () => {
  const res = await get(link, `/p/${slug}${path}`, { slug });
  const html = await res.text();
  const frame = html.match(/<iframe [^>]*sandbox="([^"]*)"[^>]* srcdoc="([^"]*)"/);
  assert.ok(frame, "the slides are in a sandboxed frame");
  assert.doesNotMatch(frame[1], /allow-same-origin|allow-top-navigation/);
  assert.ok(decodeEntities(frame[2]).includes(MARK), "the content is in the frame, as it was written");
  assert.ok(!html.replace(frame[0], "").includes("MARK"), "and nowhere else");
});

test("a link published by an earlier version is framed as well", async () => {
  const [pub] = await db.select().from(publications).where(eq(publications.slug, slug));
  const { deckVersions } = await import("./db/schema");
  const [v] = await db.select().from(deckVersions).where(eq(deckVersions.id, pub.versionId));
  await db.update(deckVersions).set({ html: `<!DOCTYPE html>\n<html lang="en" data-theme="light">\n<head>\n<title>Old</title>\n</head>\n<body>\n<main class="wd-deck">\n<section class="slide">${MARK}</section>\n</main>\n<script>\n1\n</script>\n</body>\n</html>\n` }).where(eq(deckVersions.id, v.id));
  try {
    const html = await (await get(link, `/p/${slug}`, { slug })).text();
    assert.ok(!html.replace(/srcdoc="[^"]*"/, "").includes("MARK"));
    assert.match(html, /<title>Old<\/title>/);
  } finally {
    await db.update(deckVersions).set({ html: v.html }).where(eq(deckVersions.id, v.id));
  }
});

test("a chat app still finds the title and description in the page itself", async () => {
  const html = (await (await get(link, `/p/${slug}`, { slug })).text()).replace(/srcdoc="[^"]*"/, "");
  assert.match(html, /<title>A &quot;title&quot; &amp; more<\/title>/);
  assert.match(html, /<meta property="og:title" content="A &quot;title&quot; &amp; more">/);
  assert.match(html, /<meta property="og:description" content="Org · Slides">/);
});

test("slides opened at an address of their own are sandboxed: preview, presenting, a translation and the cover", async () => {
  for (const query of ["", "?mode=present", "?lang=de"]) {
    const res = await get(preview, `/api/decks/${deckId}/preview${query}`, { id: deckId });
    assert.ok((await res.text()).includes(MARK));
    assertSandboxed(res);
  }
  assertSandboxed(await get(cover as never, `/api/projects/${deckId}/cover`, { id: deckId }));
});

test("the downloaded page is still a file, unchanged", async () => {
  const res = await get(preview, `/api/decks/${deckId}/preview?download=1`, { id: deckId });
  assert.match(res.headers.get("content-disposition")!, /^attachment;/);
  assert.ok((await res.text()).startsWith("<!DOCTYPE html>"));
});

/** An upload whose uploader named `mime`. */
async function upload(name: string, mime: string, data: string | Uint8Array) {
  const key = `org/${crypto.randomUUID()}/f`;
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  await putObject(key, bytes, mime);
  const [f] = await db.insert(knowledgeFiles).values({ orgId: "org", name, kind: "text", mime, size: bytes.byteLength, storageKey: key, uploadedBy: "admin" }).returning();
  return get(files as never, `/api/files/${f.id}`, { id: f.id });
}

test("an uploaded file opens in the browser only when its bytes are a PDF or a photo", async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  for (const [name, mime, data, type] of [
    ["page.html", "text/html", MARK, null],
    ["drawing.svg", "image/svg+xml", `<svg xmlns="http://www.w3.org/2000/svg">${MARK}</svg>`, null],
    ["photo.png", "image/png", MARK, null],
    ["offer.pdf", "application/pdf", MARK, null],
    ["offer.pdf", "text/html", `%PDF-1.7\n${MARK}`, "application/pdf"],
    ["photo.html", "text/html", png, "image/png"],
  ] as const) {
    const res = await upload(name, mime, data);
    assert.equal(res.headers.get("content-type"), type ?? "application/octet-stream", `${name} sent as ${mime}`);
    assert.match(res.headers.get("content-disposition")!, type ? /^inline;/ : /^attachment;/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  }
});

test("a free page's link names its project to the browser's storage, the same after every publish, and says so only when the page keeps something", async () => {
  const [org] = await db.select().from(orgs).where(eq(orgs.id, "org"));
  const page = async () => (await db.insert(decks).values({ orgId: "org", ownerId: "admin", kind: "page", title: "Quiz", lang: "en", markdown: "" }).returning())[0];
  const publish = async (id: string, script: string) => {
    const [deck] = await db.select().from(decks).where(eq(decks.id, id));
    await createPageVersion(deck, `<!DOCTYPE html><html lang="en"><head><title>Quiz</title></head><body><p>Quiz</p><script>${script}</script></body></html>`, "admin", "", deck.currentVersionId);
    const [saved] = await db.select().from(decks).where(eq(decks.id, id));
    const pub = await publishDeck(saved, org, "admin");
    return (await get(link, `/p/${pub.slug}`, { slug: pub.slug })).text();
  };
  const [quiz, other] = [await page(), await page()], keeping = 'parent.postMessage({type:"wd:store:get",id:1},"*")';
  const first = await publish(quiz.id, keeping), second = await publish(quiz.id, `${keeping};2`), plain = await publish(other.id, "1");
  for (const html of [first, second]) {
    assert.ok(html.includes(`"wd:page:${quiz.id}"`));
    assert.match(html, /is not sent to us/);
  }
  assert.ok(plain.includes(`"wd:page:${other.id}"`) && !plain.includes(quiz.id));
  assert.doesNotMatch(plain, /is not sent to us/);

  // Studio preview wraps the free page with auto-recovery (ttl + ping/ready), isolates storage by logged-in user + project (not ownerId), and still blocks unauthenticated requests
  const previewRes = await get(preview, `/api/decks/${quiz.id}/preview`, { id: quiz.id });
  assert.equal(previewRes.status, 200);
  const previewHtml = await previewRes.text();
  assert.match(previewHtml, /wd:ping/);
  assert.match(previewHtml, /wd:ready/);
  assert.doesNotMatch(previewHtml, /,E=0\?/);
  assert.ok(previewHtml.includes(`"wd:preview:admin:${quiz.id}"`));
  assert.ok(!previewHtml.includes(`"wd:page:${quiz.id}"`));

  // A collaborator viewing the same project gets their own preview store key, not the project owner's
  await db.insert(users).values({ id: "collab", email: "collab@example.com" });
  await db.insert(members).values({ orgId: "org", userId: "collab", role: "admin" });
  const collabCookie = await encode({ token: { sub: "collab" }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  const collabPreviewRes = await get(preview, `/api/decks/${quiz.id}/preview`, { id: quiz.id }, collabCookie);
  assert.equal(collabPreviewRes.status, 200);
  const collabPreviewHtml = await collabPreviewRes.text();
  assert.ok(collabPreviewHtml.includes(`"wd:preview:collab:${quiz.id}"`));
  assert.ok(!collabPreviewHtml.includes(`"wd:preview:admin:${quiz.id}"`));

  // Static cover thumbnail omits expiry probing (E=0) and keeps no storage key (K=null)
  const coverRes = await get(cover as never, `/api/projects/${quiz.id}/cover`, { id: quiz.id });
  assert.equal(coverRes.status, 200);
  const coverHtml = await coverRes.text();
  assert.match(coverHtml, /,E=0\?/);
  assert.match(coverHtml, /,K=null,/);
  const anonHeaders = new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" });
  const anonCookies = new ResponseCookies(new Headers());
  const anonReq = { type: "request", phase: "action", headers: anonHeaders, cookies: anonCookies, mutableCookies: anonCookies, userspaceMutableCookies: anonCookies };
  await assert.rejects(
    () => workAsyncStorage.run({ route: `/api/decks/${quiz.id}/preview`, incrementalCache: {} } as never, () =>
      workUnitAsyncStorage.run(anonReq as never, () => preview.GET(new NextRequest(`http://localhost:3000/api/decks/${quiz.id}/preview`, { headers: anonHeaders }), { params: Promise.resolve({ id: quiz.id }) }))),
    (err: { digest?: string }) => typeof err?.digest === "string" && err.digest.startsWith("NEXT_REDIRECT;replace;/login;"),
  );
});
