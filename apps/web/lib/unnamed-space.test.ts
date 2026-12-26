// A space nobody has named has a stand-in for a name in the database. What the readers of its pages get instead: the
// public link's own answers, for slides and web pages, those published before included, and what a draft is rendered to.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { ESLint } from "eslint";
import { NextRequest } from "next/server";
import { decodeEntities } from "@webdeck/deck";
import { authorOf } from "./author";
import { hashPassword } from "./crypto";
import { db } from "./db";
import { decks, deckTranslations, deckVersions, orgs, publicationLangs, publications, users } from "./db/schema";
import { SOURCE_KEPT } from "./slides/translations";
import { createPageVersion, draftForReaders, loadPublication, publishDeck } from "./publish";

process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
const NONE = ["Allpage 用户", "Allpage user", "WebDeck 用户", "WebDeck user"], STAND_IN = /(?:Allpage|WebDeck) (?:用户|user)/;
const NOTE = "邮箱只给发这份内容的人和他的团队，用于与您联系。|Your email is shared only with the person who sent this page and their team, so they can follow up.";

let link: typeof import("../app/p/[slug]/route"), passwordHash: string;
before(async () => {
  await migrated();
  link = await import("../app/p/[slug]/route");
  passwordHash = await hashPassword("right-1234");
  await db.insert(users).values({ id: "lin", email: "lin@example.com" });
});

type Space = { name: string; companyName?: string };
/** A published link of a space with this name. */
async function published({ name, companyName }: Space, kind: "slides" | "page", o: { lang?: string; customerName?: string } = {}) {
  const id = crypto.randomUUID(), lang = o.lang ?? "zh-CN";
  const [org] = await db.insert(orgs).values({ id, slug: id, name, brand: { companyName }, settings: { personalOf: "lin" } }).returning();
  const [deck] = await db.insert(decks).values({ orgId: id, ownerId: "lin", kind, title: "T500", lang, customerName: o.customerName, theme: "vault", markdown: kind === "page" ? "" : lang === "en" ? "# Bottles for your stores in Germany" : "# 保温杯报价" }).returning();
  if (kind === "page") {
    const { versionId } = await createPageVersion(deck, "<!DOCTYPE html><html><head><title>T500</title></head><body>x</body></html>", "lin", "", null);
    deck.currentVersionId = versionId;
  } else if (lang !== "en") await db.insert(deckTranslations).values({ deckId: deck.id, sourceMarkdown: deck.markdown, sourceVersionId: SOURCE_KEPT, lang: "en", markdown: "# Bottles for your stores in Germany" });
  const pub = await publishDeck(deck, org, "lin");
  const set = (patch: Partial<typeof publications.$inferInsert>) => db.update(publications).set({ passwordHash: null, requireEmail: false, expiresAt: null, revokedAt: null, ...patch }).where(eq(publications.id, pub.id));
  const get = async (query = "") => {
    const { value } = await actAs("", () => link.GET(new NextRequest(`http://localhost:3000/p/${pub.slug}${query}`), { params: Promise.resolve({ slug: pub.slug }) }), { session: "" });
    return { status: value!.status, html: await value!.text() };
  };
  return { org, deck, pub, set, get };
}
type Link = Awaited<ReturnType<typeof published>>;

const from = (html: string) => html.match(/<p class="org">([^<]*)<\/p>/)?.[1];
const note = (html: string) => html.match(/<p class="note">(.*?)<span class="en" lang="en">(.*?)<\/span><\/p>/)?.slice(1).join("|");
const meta = (html: string) => ["description", "og:description", "og:site_name"].map((name) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`))?.[1]);

/** Every page a link can answer with instead of its content. */
async function gates({ set, get }: Link) {
  const at = async (patch: Partial<typeof publications.$inferInsert>, query?: string) => { await set(patch); const r = await get(query); await set({}); return r; };
  return {
    password: await at({ passwordHash }), wrong: await at({ passwordHash }, "?e=pw"), email: await at({ requireEmail: true }), noEmail: await at({ requireEmail: true }, "?e=em"),
    expired: await at({ expiresAt: new Date(0) }), revoked: await at({ revokedAt: new Date() }),
  };
}

test("the pages before a link's content are headed Allpage, and the one that asks for an address says who gets it", async () => {
  for (const name of NONE) for (const kind of ["slides", "page"] as const) {
    const all = await gates(await published({ name }, kind));
    assert.deepEqual(Object.values(all).map((r) => r.status), [401, 401, 401, 401, 410, 410]);
    for (const [what, { html }] of Object.entries(all)) {
      assert.equal(from(html), "Allpage", what);
      assert.doesNotMatch(html, STAND_IN, what);
    }
    assert.deepEqual([note(all.email.html), note(all.noEmail.html)], [NOTE, NOTE]);
  }
});

test("a space with a name goes by it there, the public one first, word for word as before", async () => {
  for (const [space, name] of [[{ name: "Kaiyue" }, "Kaiyue"], [{ name: "后台", companyName: "Kaiyue &amp; Co" }, "Kaiyue &amp;amp; Co"], [{ name: NONE[0], companyName: "Kaiyue GmbH" }, "Kaiyue GmbH"]] as const) {
    const all = await gates(await published(space, "slides"));
    for (const [what, { html }] of Object.entries(all)) assert.equal(from(html), name, what);
    assert.equal(note(all.email.html), `邮箱仅提供给 ${name}，用于与您联系。|Your email is shared only with ${name} so they can follow up.`);
  }
});

/** What a chat app reads of the link, in the slides' own language and in their translation. */
const previews = async ({ get }: Link) => { const own = (await get()).html, english = (await get("?lang=en")).html; for (const html of [own, english]) assert.doesNotMatch(decodeEntities(html), STAND_IN); return [meta(own), meta(english)]; };
const said = (name: string, zh: string, en: string) => [zh, en].map((text) => [`${name} · ${text}`, `${name} · ${text}`, name]);

test("the preview of a link names Allpage, with the customer as before, also for one published before", async () => {
  for (const name of NONE) {
    assert.deepEqual(await previews(await published({ name }, "slides")), said("Allpage", "幻灯片", "Slides"));
    const old = await published({ name }, "slides", { customerName: "Müller" });
    const then = (html: string) => html.replace(/(<meta (?:name|property)="(?:description|og:description|og:site_name)" content=")Allpage/g, `$1${name}`);
    const [v] = await db.select().from(deckVersions).where(eq(deckVersions.id, old.pub.versionId)), [l] = await db.select().from(publicationLangs).where(eq(publicationLangs.publicationId, old.pub.id));
    for (const { html } of [v, l]) assert.equal(then(html).split(`content="${name}`).length, 4);
    await db.update(deckVersions).set({ html: then(v.html) }).where(eq(deckVersions.id, v.id));
    await db.update(publicationLangs).set({ html: then(l.html) }).where(eq(publicationLangs.publicationId, old.pub.id));
    assert.deepEqual(await previews(old), said("Allpage", "给 Müller 的幻灯片", "Slides for Müller"));
    // publishing the same slides again finds them published already
    assert.equal((await publishDeck((await db.select().from(decks).where(eq(decks.id, old.deck.id)))[0], old.org, "lin")).versionId, v.id);
  }
  assert.deepEqual(await previews(await published({ name: "后台", companyName: "Kaiyue GmbH" }, "slides", { customerName: "Müller" })), said("Kaiyue GmbH", "给 Müller 的幻灯片", "Slides for Müller"));
  assert.deepEqual(await previews(await published({ name: "Kaiyue" }, "slides")), said("Kaiyue", "幻灯片", "Slides"));
});

test("neither the open page, the draft as it is presented, downloaded and printed, nor a title for want of one has the stand-in", async () => {
  for (const name of NONE) for (const kind of ["slides", "page"] as const) for (const lang of ["zh-CN", "en"]) {
    const it = await published({ name }, kind, { lang }), page = await it.get();
    assert.equal(page.status, 200);
    assert.doesNotMatch(decodeEntities(page.html), STAND_IN);
    if (kind === "slides") assert.doesNotMatch(await draftForReaders(it.deck, it.org), STAND_IN);
  }
  for (const [space, title] of [[{ name: NONE[2] }, "Allpage"], [{ name: "Kaiyue" }, "Kaiyue"]] as const) {
    const { pub } = await published(space, "page");
    await db.update(deckVersions).set({ slideTitles: ["an earlier title"], html: "<!DOCTYPE html><html><head></head><body>x</body></html>" }).where(eq(deckVersions.id, pub.versionId));
    assert.equal((await loadPublication(pub.slug))!.title, title);
  }
});

test("the AI is not told the stand-in as a company's name either, once a public name was filled in and emptied again", () => {
  for (const name of NONE) assert.deepEqual(authorOf({ name, brand: { companyName: "" }, settings: {} }), { kind: "unnamed-person" });
});

const eslint = new ESLint({ cwd: fileURLToPath(new URL("..", import.meta.url)), overrideConfigFile: "lint-rules.config.mjs", allowInlineConfig: false });
const told = async (code: string, filePath = "lib/new.ts") => (await eslint.lintText(`export const f = (org, brand, name, form) => ${code};`, { filePath }))[0].messages.map((m) => m.message).join("\n");

test("choosing between the public name and the space's anywhere but in lib/author.ts is refused", async () => {
  for (const code of ["org.brand.companyName || org.name", "org.brand?.companyName ?? org.name", "brand.companyName ? brand.companyName : name", 'form.title ?? (org.brand.companyName || org.name || "x")']) assert.match(await told(code), /senderOf/, code);
  for (const code of ['org.brand.companyName ?? ""', "({ companyName: form.companyName, name: org.name })", "brand.companyName || name !== org.name"]) assert.equal(await told(code), "", code);
  assert.equal(await told("org.brand.companyName || org.name", "lib/author.ts"), "");
});
