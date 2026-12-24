// Versions are never deleted, but the studios list only the newest 30 at once. Every one must be reachable from there,
// and those that readers got told apart from the ones kept automatically.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { asc, eq } from "drizzle-orm";
import { db } from "./db";
import { decks, deckVersions, members, orgs, publications, users } from "./db/schema";
import { closedReason } from "./gate";
import { createPageVersion, publishDeck } from "./publish";
import { markOf } from "./slides/draft";
import { hasEarlier, joinVersions, type VersionRow } from "./slides/version-list";
import { listVersions } from "./slides/versions";

let slides: typeof import("../app/(admin)/slides/actions");
let pages: typeof import("../app/(admin)/pages/actions");
let store: typeof import("./slides/store");
let org: typeof orgs.$inferSelect;
before(async () => {
  await migrated();
  [slides, pages, store] = await Promise.all([import("../app/(admin)/slides/actions"), import("../app/(admin)/pages/actions"), import("./slides/store")]);
  await db.insert(users).values(["a", "viewer", "outsider"].map((id) => ({ id, email: `${id}@example.com`, name: id })));
  [org] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
  await db.insert(members).values([{ orgId: "org", userId: "a", role: "admin" }, { orgId: "org", userId: "viewer", role: "rep" }]);
});

const read = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
const stored = (id: string) => db.select().from(deckVersions).where(eq(deckVersions.deckId, id)).orderBy(asc(deckVersions.version));
const started = async (kind: "slides" | "page") => (await db.insert(decks).values({ orgId: "org", ownerId: "a", kind, title: "报价", lang: "zh-CN", theme: "vault", markdown: "", visibility: "org" }).returning())[0].id;
const publish = async (id: string) => publishDeck(await read(id), org, "a");
const says = async (id: string, words: string, instruction = "改一下") => {
  const deck = await read(id);
  if (deck.kind === "page") return createPageVersion(deck, `<!DOCTYPE html><html lang="zh-CN"><title>报价</title><p>${words}</p></html>`, "a", instruction, deck.currentVersionId);
  return store.saveTurn({ deck, org, userId: "a", instruction, slideIndex: null, slides: [`# ${words}`], values: [], charts: [], reply: "好", lang: null, noticeLang: "zh", rejected: [], userText: "" });
};
const types = (id: string, markdown: string) => actAs("a", async () => slides.saveReportText(id, markdown, markOf((await read(id)).markdown)));

/** Everything the list shows after pressing 更早的版本 to the end, and how often that was. `meanwhile` runs before the second press. */
async function readAll(id: string, who = "a", meanwhile?: () => Promise<unknown>) {
  const deck = await read(id);
  let newest: VersionRow[] = await listVersions(deck);
  let listed = newest, presses = 0;
  while (hasEarlier(listed)) {
    if (presses === 1 && meanwhile) { await meanwhile(); newest = await listVersions(deck); listed = joinVersions(newest, listed); }
    const { value } = await actAs(who, () => slides.earlierVersions(id, listed.at(-1)!.version));
    listed = joinVersions(newest, [...listed, ...value!]);
    assert.ok(++presses <= 5, "the end of the list is not reached");
  }
  return { listed, presses };
}

for (const kind of ["slides", "page"] as const) test(`${kind}: with more than 30 versions every one is found once, and the first can be restored word for word`, async () => {
  const id = await started(kind);
  await says(id, "第一稿  “引号” 🚲");
  await publish(id);
  // someone who asks the AI to publish has not published
  await says(id, "写着玩", "publish");
  for (let i = 0; i < 65; i++) {
    if (kind === "slides" && i % 20 === 5) await types(id, `# 手写的 ${i}\n`);
    await says(id, `第 ${i} 稿`);
  }
  await publish(id);
  const all = await stored(id);
  assert.ok(all.length > 60);

  const { listed, presses } = await readAll(id, "a", async () => { await says(id, "中间来的一稿"); await says(id, "又一稿"); });
  assert.deepEqual(listed.map((v) => v.version), Array.from({ length: all.length + 2 }, (_, i) => all.length + 2 - i));
  assert.equal(presses, Math.ceil(all.length / 30) - 1);

  const [pub] = await db.select().from(publications).where(eq(publications.deckId, id));
  const first = kind === "slides" ? 2 : 1;
  assert.deepEqual(listed.filter((v) => v.published).map((v) => v.version), [pub.version, first]);
  assert.equal(listed.filter((v) => v.note === "kept:before-ai").length, kind === "slides" ? 3 : 0);

  const oldest = listed.at(-1)!;
  const { value } = await actAs<{ ok: boolean }>("a", async () => (kind === "slides" ? slides.restoreSlidesVersion(id, oldest.version, markOf((await read(id)).markdown)) : pages.restorePageVersion(id, oldest.id)));
  assert.ok(value!.ok);
  const now = (await stored(id)).at(-1)!;
  assert.equal(now.id, (await read(id)).currentVersionId);
  assert.equal(kind === "slides" ? (await read(id)).markdown : now.html, kind === "slides" ? all[0].markdown : all[0].html);
});

test("whoever may open the slides may list their versions, and nobody else", async () => {
  const id = await started("slides");
  for (let i = 0; i < 32; i++) await says(id, `第 ${i} 稿`);
  assert.equal((await readAll(id, "viewer")).listed.length, 32);
  // to them the project does not exist, or they are sent elsewhere
  const answer = (who: string) => actAs(who, () => slides.earlierVersions(id, 3)).then((r) => r.value, () => undefined);
  assert.equal((await answer("viewer"))?.length, 2);
  assert.equal(await answer("outsider"), undefined);
  await db.update(decks).set({ visibility: "private" }).where(eq(decks.id, id));
  assert.equal(await answer("viewer"), undefined);
});

/** What the server gives the studio's client component for `who`, and the page names of the readers panel. */
async function opened(kind: "slides" | "page", id: string, who: string) {
  const at = { params: Promise.resolve({ id }), searchParams: Promise.resolve({}) };
  const { value } = await actAs(who, async () => (kind === "slides" ? (await import("../app/(studio)/slides/[id]/page")).default(at) : (await import("../app/(studio)/pages/[id]/page")).default(at)));
  return value!.props as { versions: VersionRow[]; slots: { analytics: { props: { slideTitles: string[] } } } | null };
}

for (const kind of ["slides", "page"] as const) test(`${kind}: the browser of someone who may only view gets of a version what the list shows, not the titles of slides deleted since`, async () => {
  const id = await started(kind);
  const GONE = "删掉的那一页";
  await says(id, GONE);
  for (let i = 0; i < 31; i++) await says(id, `现在的 ${i}`);
  assert.ok((await stored(id))[0].slideTitles.length > 0);
  // a free page takes its name from its first <title>, which every version shares
  if (kind === "page") await db.update(deckVersions).set({ slideTitles: [GONE] }).where(eq(deckVersions.deckId, id));
  else await store.saveTurn({ deck: await read(id), org, userId: "a", instruction: "加一页", slideIndex: null, slides: ["# 现在的", `# ${GONE}`], values: [], charts: [], reply: "好", lang: null, noticeLang: "zh", rejected: [], userText: "" });
  await says(id, "最后一稿");

  const page = await opened(kind, id, "viewer");
  const { value: earlier } = await actAs("viewer", () => slides.earlierVersions(id, page.versions.at(-1)!.version));
  assert.equal(page.versions.length, 30);
  assert.ok(earlier!.length > 1);
  for (const row of [...page.versions, ...earlier!]) assert.deepEqual(Object.keys(row).sort(), ["at", "id", "note", "published", "version"]);
  assert.equal(page.slots, null);
  assert.equal(JSON.stringify([page, earlier]).includes(GONE), false);
});

test("the readers panel names the slides as they are in the version the draft came from, also when a newer one was only kept", async () => {
  const id = await started("slides");
  await says(id, "先前的");
  await says(id, "现在的");
  assert.ok((await actAs("a", () => slides.keepReportText(id, "# 没有用上的\n"))).value!.ok);
  const { slots } = await opened("slides", id, "a");
  assert.deepEqual(slots!.analytics.props.slideTitles, ["现在的"]);
});

test("a closed link's version was published, and is no longer live", async () => {
  const id = await started("page");
  await says(id, "一稿");
  await publish(id);
  const pub = async () => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];
  assert.equal(closedReason(await pub()), null);
  for (const closed of [{ revokedAt: new Date() }, { revokedAt: null, expiresAt: new Date(Date.now() - 1000) }]) {
    await db.update(publications).set(closed).where(eq(publications.deckId, id));
    assert.notEqual(closedReason(await pub()), null);
    assert.deepEqual((await listVersions(await read(id))).map((v) => v.published), [true]);
  }
});

test("so many new versions that the ones read before no longer follow: the list starts over and nothing is skipped unseen", () => {
  const row = (version: number): VersionRow => ({ id: String(version), version, note: "", at: "", published: false });
  const rows = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => row(from - i));
  assert.deepEqual(joinVersions(rows(130, 101), rows(100, 41)).at(-1)!.version, 41);
  assert.deepEqual(joinVersions(rows(131, 102), rows(100, 41)).at(-1)!.version, 102);
  assert.equal(hasEarlier(rows(131, 102)), true);
  assert.equal(hasEarlier(rows(2, 1)), false);
  assert.equal(hasEarlier([]), false);
});
