// Changing the words of a free page by hand, with the site's own actions, routes and database.
import { actAs } from "../test-session";
import { migrated } from "../db/test-db";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "../db";
import { deckMessages, deckVersions, decks, generations, members, orgs, publications, users } from "../db/schema";
import { createPageVersion } from "../publish";
import { publishReportAs } from "../slides/publishing";
import { listVersions } from "../slides/versions";
import { readPage, updatePage } from "../connector/pages";
import { editPageText, restorePageVersion } from "@/app/(admin)/pages/actions";
import { EDIT_RUNTIME } from "./edit-runtime";
import { signDocToken, signEditToken, verifyDocToken } from "./image-url";
import { acquireLock, lockView } from "./lock";
import { RUN_MARK } from "./text-messages";

process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
const HTML = `<!doctype html><html lang="en"><head><title>Party</title></head><body><h1>Company party</h1><p>At 6 pm</p><p>At 6 pm</p></body></html>`;
let preview: typeof import("@/app/api/decks/[id]/preview/route"), doc: typeof import("@/app/api/pages/doc/[token]/route"), cover: typeof import("@/app/api/projects/[id]/cover/route");
let org: typeof orgs.$inferSelect;

before(async () => {
  await migrated();
  [preview, doc, cover] = await Promise.all([import("@/app/api/decks/[id]/preview/route"), import("@/app/api/pages/doc/[token]/route"), import("@/app/api/projects/[id]/cover/route")]);
  await db.insert(users).values(["ann", "bob", "eve"].map((id) => ({ id, email: `${id}@example.com`, name: id })));
  [org] = await db.insert(orgs).values({ id: "org", name: "Org", slug: "org" }).returning();
  await db.insert(members).values([{ orgId: "org", userId: "ann", role: "rep" }, { orgId: "org", userId: "bob", role: "admin" }, { orgId: "org", userId: "eve", role: "rep" }]);
});
beforeEach(async () => {
  await db.delete(publications);
  await db.delete(decks);
  await db.insert(decks).values({ id: "d", orgId: "org", ownerId: "ann", kind: "page", title: "Party", lang: "en", visibility: "org" });
  await createPageVersion(await deck(), HTML, "ann", "first", null);
});

const deck = async () => (await db.select().from(decks).where(eq(decks.id, "d")))[0];
const rows = () => db.select().from(deckVersions).where(eq(deckVersions.deckId, "d")).orderBy(deckVersions.version);
const now = async () => { const id = (await deck()).currentVersionId; return (await rows()).find((v) => v.id === id)!; };
const edit = async (who: string, run: number, was: string, text: string, base?: string, id = randomBytes(16).toString("hex")) => (await actAs(who, async () => editPageText("d", { id, base: base ?? (await now()).id, run, was, text }))).value!;
const done = async (...args: Parameters<typeof edit>) => { const r = await edit(...args); assert.ok(r.ok, JSON.stringify(r)); return r.value.versionId; };
const whyNot = async (...args: Parameters<typeof edit>) => { const before = await rows(), r = await edit(...args); assert.deepEqual(await rows(), before, "nothing was written"); return r.ok ? null : r.error.code; };
const get = async <P,>(who: string, route: { GET(req: NextRequest, ctx: { params: Promise<P> }): Promise<Response> }, params: P) =>
  (await actAs(who, () => route.GET(new NextRequest("http://localhost:3000/x"), { params: Promise.resolve(params) }))).value!;
const publish = async () => publishReportAs("ann", org, await deck());

test("changed words are a new version, with nothing asked of the AI", async () => {
  const id = await done("ann", 0, "Company party", "Company evening");
  const v = await now();
  assert.equal(v.id, id);
  assert.equal(v.html, HTML.replace("Company party", "Company evening"));
  assert.deepEqual((await rows()).map((r) => [r.version, r.note]), [[1, "first"], [2, "by-hand"]]);
  assert.equal((await deck()).title, "Party");
  assert.equal((await db.select().from(generations)).length, 0);
  assert.equal((await db.select().from(deckMessages)).length, 0);
});

test("several changes in a row are one version, each under an id of its own, and the one before them stays to go back to", async () => {
  const first = await done("ann", 0, "Company party", "Company evening"), begun = (await now()).createdAt;
  const second = await done("ann", 2, "At 6 pm", "At 7 pm");
  const third = await done("ann", 1, "At 6 pm", "At 8 pm");
  assert.equal(new Set([first, second, third]).size, 3);
  const all = await rows();
  assert.deepEqual(all.map((v) => v.version), [1, 2]);
  assert.equal(all[1].html, HTML.replace("Company party", "Company evening").replace("<p>At 6 pm</p><p>At 6 pm</p>", "<p>At 8 pm</p><p>At 7 pm</p>"));
  assert.deepEqual(all[1].createdAt, begun, "the half hour counts from the first change");
  const back = (await actAs("ann", () => restorePageVersion("d", all[0].id))).value!;
  assert.ok(back.ok);
  assert.equal((await now()).html, HTML);
  assert.deepEqual((await listVersions(await deck())).map((v) => v.version), [3, 2, 1]);
});

test("another person, half an hour, and a version somebody got each begin a new version", async () => {
  await done("ann", 0, "Company party", "A");
  await done("bob", 0, "A", "B");
  assert.deepEqual((await rows()).map((v) => [v.version, v.createdBy]), [[1, "ann"], [2, "ann"], [3, "bob"]]);
  await db.update(deckVersions).set({ createdAt: new Date(Date.now() - 31 * 60_000) }).where(eq(deckVersions.id, (await now()).id));
  await done("bob", 0, "B", "C");
  assert.deepEqual((await rows()).map((v) => v.version), [1, 2, 3, 4]);
});

test("a published version is never taken away, also not once the link has moved on to a newer one", async () => {
  await done("ann", 0, "Company party", "A");
  const { pub } = await publish();
  await done("ann", 0, "A", "B");
  const link = async () => (await db.select({ html: deckVersions.html, version: publications.version }).from(publications).innerJoin(deckVersions, eq(deckVersions.id, publications.versionId)))[0];
  assert.deepEqual(await link(), { html: HTML.replace("Company party", "A"), version: 2 }, "the link shows what was published");
  assert.ok((await now()).version > pub.version, "so the studio offers to publish the update");
  await publish();
  await done("ann", 0, "B", "C");
  assert.deepEqual((await rows()).map((v) => v.version), [1, 2, 3, 4]);
});

test("publishing and changing words at the same moment: what was published is there", async () => {
  await done("ann", 0, "Company party", "A");
  const base = (await now()).id;
  for (const order of [0, 1]) {
    const jobs = [() => publish(), () => edit("ann", 1, "At 6 pm", `At 7 pm ${order}`, base)];
    await Promise.allSettled((order ? jobs.reverse() : jobs).map((run) => run()));
    const [pub] = await db.select().from(publications);
    assert.ok((await rows()).some((v) => v.id === pub.versionId));
    assert.ok(await now(), "and so is the current one");
  }
});

test("a version that is not current any more is refused, whoever comes with it, and the words stay", async () => {
  const old = await deck();
  const seen = await readPage({ user: { id: "ann" }, org, role: "rep" } as never, "d", async () => false);
  await done("ann", 0, "Company party", "A");
  const replaced = await deck();
  await done("ann", 0, "A", "B");
  assert.equal(await whyNot("bob", 1, "At 6 pm", "x", old.currentVersionId!), "page.stale");
  assert.equal(await whyNot("bob", 1, "At 6 pm", "x", replaced.currentVersionId!), "page.stale", "nor the one whose place was taken");
  for (const base of [old, replaced]) await assert.rejects(createPageVersion(base, HTML, "bob", "AI", base.currentVersionId), (e: { said?: { code: string } }) => e.said?.code === "page.stale");
  await assert.rejects(updatePage({ user: { id: "ann" }, org, role: "rep" } as never, { id: "d", revision: seen.revision, html: HTML }), /changed after you read it/);
  assert.ok((await now()).html.includes("<h1>B</h1>"));
});

test("words that read differently, are not there or would be gone are refused", async () => {
  assert.equal(await whyNot("ann", 0, "Company evening", "x"), "text.changed");
  assert.equal(await whyNot("ann", 99, "Company party", "x"), "text.changed");
  assert.equal(await whyNot("ann", 0, "Company party", "  "), "text.empty");
});

test("only those who may edit, and nobody while the AI writes, for them or for somebody else", async () => {
  assert.equal(await whyNot("eve", 0, "Company party", "x"), "forbidden");
  await db.insert(users).values({ id: "stranger", email: "stranger@example.com" }).onConflictDoNothing();
  const before = await rows();
  assert.equal(await edit("stranger", 0, "Company party", "x"), undefined, "sent away");
  assert.deepEqual(await rows(), before);
  assert.ok(await acquireLock("d", "bob", { renew: false }));
  assert.equal(await whyNot("ann", 0, "Company party", "x"), "page.busyBy");
  assert.equal(await whyNot("bob", 0, "Company party", "x"), "page.busy");
});

test("a colleague's open studio hears of every change, and its preview has the new words", async () => {
  const seen = new Set<string | null>();
  for (const [was, text] of [["Company party", "A"], ["A", "B"], ["B", "C"]]) {
    await done("ann", 0, was, text);
    seen.add((await lockView(await deck(), "bob")).versionId);
  }
  assert.equal(seen.size, 3);
  assert.ok((await shownTo("bob")).page.includes(">C</h1>"));
});

/** The preview for a person: its outer page, and the page itself. */
async function shownTo(who: string) {
  const outer = await (await get(who, preview, { id: "d" })).text();
  const token = /\/api\/pages\/doc\/([^"]+)"/.exec(outer)![1];
  return { outer, page: await (await get(who, doc, { token })).text() };
}

test("somebody who may edit gets the marks and the script; the rest of the page is what a viewer gets", async () => {
  const mine = await shownTo("ann"), theirs = await shownTo("eve");
  assert.ok(mine.page.includes(` ${RUN_MARK}="0"`) && mine.page.includes(EDIT_RUNTIME));
  assert.equal(mine.page.replace(new RegExp(` ${RUN_MARK}="[\\d,]+"`, "g"), "").replace(`<script>${EDIT_RUNTIME}</script>`, ""), theirs.page);
  for (const html of [theirs.page, theirs.outer]) for (const sign of [RUN_MARK, "wd-texts", "wd:words", "wd:edit"]) assert.ok(!html.includes(sign), sign);
});

test("the preview and the answer to a save name the version and the exact HTML it has, and the version has the id that was asked for", async () => {
  const sha256 = (html: string) => createHash("sha256").update(html).digest("hex");
  const told = async () => JSON.parse(/id="wd-texts">(.*?)<\/script>/.exec((await shownTo("ann")).outer)![1]) as { version: string; mark: string };
  const { id: first } = await now(), id = "0123456789abcdef".repeat(2);
  assert.deepEqual([(await told()).version, (await told()).mark], [first, sha256(HTML)]);
  assert.deepEqual(await edit("ann", 0, "Company party", "A", undefined, id), { ok: true, value: { versionId: id, mark: sha256(HTML.replace("Company party", "A")) } });
  assert.deepEqual([(await told()).version, (await told()).mark], [id, sha256((await now()).html)]);
  for (const bad of ["", "x", `${id}0`, first]) assert.equal(await whyNot("ann", 0, "A", "B", undefined, bad), "text.save");
  assert.equal(await whyNot("ann", 0, "Company party", "A", first, id), "page.stale", "the same save once more");
});

test("no save can give a version the id of one that is gone: an id never stands for other HTML", async () => {
  /** What the id stands for, by everything that was ever stored under it. */
  const stood = new Map<string, Set<string>>();
  const look = async () => { for (const v of await rows()) stood.set(v.id, (stood.get(v.id) ?? new Set()).add(v.html)); };
  /** A save that also asks for an id, as a studio of somebody's own making can. */
  const claims = async (id: string, run: number, was: string, text: string) => { const r = await edit("ann", run, was, text, undefined, id); await look(); return r; };
  const gone = "a".repeat(32), other = "b".repeat(32);
  await look();
  await claims(gone, 0, "Company party", "A");
  const seen = (await now()).id;
  await claims(gone, 0, "A", "B");
  await claims(other, 0, "B", "C");
  await claims(gone, 0, "C", "D");
  for (const [id, pages] of stood) assert.equal(pages.size, 1, `${id} stood for ${pages.size} pages`);
  assert.equal(await whyNot("bob", 1, "At 6 pm", "x", seen), "page.stale", "who saw a version that is gone does not write over what came after it");
});

test("words changed and changed back give the page of before, but not its id", async () => {
  const ids = [(await now()).id];
  for (const [was, text] of [["Company party", "A"], ["A", "Company party"], ["Company party", "A"], ["A", "Company party"]]) ids.push(await done("ann", 0, was, text));
  assert.equal((await now()).html, HTML);
  assert.equal(new Set(ids).size, ids.length);
});

test("a public page carries nothing for editing, not even with a token that asks for it", async () => {
  await done("ann", 0, "Company party", "</script><script>x</script>");
  const { pub } = await publish();
  const page = await (await get("ann", doc, { token: await signDocToken(pub.versionId, false, 60_000, pub.id) })).text();
  for (const sign of [RUN_MARK, "wd-texts", "wd:words", "wd:edit"]) assert.ok(!page.includes(sign), sign);
  assert.ok(page.includes("<h1>&lt;/script&gt;&lt;script&gt;x&lt;/script&gt;</h1>"));
  assert.equal((await verifyDocToken(await signEditToken("v", true, 60_000)))?.edit, true);
  assert.equal((await verifyDocToken(await signDocToken("v", true, 60_000)))?.edit, undefined);
  const outer = (await shownTo("ann")).outer;
  assert.equal(outer.split("</script>").length, (await shownTo("eve")).outer.split("</script>").length + 1, "words cannot end the list they stand in");
});

test("a cover is asked for again each time: the version it shows may be gone", async () => {
  assert.equal((await get("ann", cover, { id: "d" })).headers.get("cache-control"), "private, no-store");
});
