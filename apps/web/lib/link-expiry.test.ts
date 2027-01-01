// A link set to a day stays open until that day is over where the person who set it is, and nobody moves it without
// picking another day. Goes through the publish dialog itself: what it shows, and what its form saves.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { afterEach, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { decks, deckVersions, members, orgs, publications, users } from "./db/schema";
import type { Edits, Fields, FormSaved } from "./form-edits";

process.env.TZ = "UTC"; // as the server has it
const SHANGHAI = "Asia/Shanghai", LOS_ANGELES = "America/Los_Angeles";
const NOW = Date.parse("2026-01-01T00:00:00Z");

beforeEach(() => mock.timers.enable({ apis: ["Date"], now: NOW }));
afterEach(() => mock.timers.reset());

let panel: typeof import("../app/(studio)/slides/[id]/publish-panel").PublishPanel;
let pages: typeof import("../app/(admin)/pages/actions");
let slides: typeof import("../app/(admin)/slides/actions");
let markNow: (id: string) => Promise<string>;
before(async () => {
  await migrated();
  ({ PublishPanel: panel } = await import("../app/(studio)/slides/[id]/publish-panel"));
  [pages, slides] = await Promise.all([import("../app/(admin)/pages/actions"), import("../app/(admin)/slides/actions")]);
  const [{ publishMark }, { loadDeckData }] = await Promise.all([import("./slides/draft"), import("./slides/store")]);
  markNow = async (id) => publishMark((await deckOf(id)).markdown, await loadDeckData(id));
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(users).values([{ id: "a", email: "a@example.com", name: "Lin" }, { id: "b", email: "b@example.com", name: "Ana" }]);
  await db.insert(members).values([{ orgId: "org", userId: "a", role: "admin" }, { orgId: "org", userId: "b", role: "admin" }]);
});

const deckOf = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
const linkOf = async (id: string) => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];
const until = async (id: string) => (await linkOf(id)).expiresAt?.toISOString() ?? null;

async function freePage() {
  const [{ id }] = await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "page", title: "Offer", lang: "en", markdown: "" }).returning();
  const [version] = await db.insert(deckVersions).values({ deckId: id, version: 1, markdown: "", html: "<!DOCTYPE html><html lang=en><title>Offer</title><p>Offer</p></html>", slides: 1, slideTitles: ["Offer"], createdBy: "a" }).returning();
  await db.update(decks).set({ currentVersionId: version.id }).where(eq(decks.id, id));
  return id;
}
const someSlides = async () => (await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "slides", title: "Quote", lang: "en", theme: "vault", markdown: "# One\n" }).returning())[0].id;

type Props = { name?: string; fields?: Fields; save?: (edits: Edits) => Promise<FormSaved>; hint?: string; children?: unknown };
const find = (node: unknown, wanted: (p: Props) => boolean): Props | undefined => {
  if (Array.isArray(node)) return node.map((n) => find(n, wanted)).find(Boolean);
  const props = (node as { props?: Props } | null)?.props;
  return props && (wanted(props) ? props : find(props.children, wanted));
};

/** The publish dialog as `who` opens it in `tz`. A save sends the changed fields with what they said, from wherever they are by then. */
async function opened(who: string, tz: string, id: string, lang = "en") {
  const deck = await deckOf(id);
  const mark = deck.kind === "page" ? "" : await markNow(id);
  const publish = deck.kind === "page" ? pages.publishPage.bind(null, id) : slides.publishSlides.bind(null, id, mark);
  const { value } = await actAs(who, async () => panel({
    deck, pub: (await linkOf(id)) ?? null, outdated: false, placeholders: { total: 0, pages: [] }, published: undefined,
    actions: { publish, save: deck.kind === "page" ? pages.savePageLink.bind(null, id) : slides.saveSlidesLink.bind(null, id), revoke: async () => {} } as never, canManage: true,
  }), { cookies: { tz, lang } });
  const { fields, save } = find(value, (p) => !!p.save)!;
  const field = find(value, (p) => (p.children as { props?: Props } | null)?.props?.name === "expiresAt")!;
  return {
    day: fields!.expiresAt, hint: field.hint!, max: (field.children as { props: { max?: string } }).props.max,
    save: async (changes: Fields, now = tz) =>
      (await actAs(who, () => save!(Object.fromEntries(Object.entries(changes).map(([name, v]) => [name, { was: fields![name], now: v }]))), { cookies: { tz: now, lang } })).value!,
  };
}
const set = async (id: string, tz: string, day: string) => assert.ok((await (await opened("a", tz, id)).save({ expiresAt: day })).ok);

const DAYS = [
  ["Shanghai", SHANGHAI, "2026-12-31", "2026-12-31T15:59:59.000Z"],
  ["Los Angeles", LOS_ANGELES, "2026-12-31", "2027-01-01T07:59:59.000Z"],
  ["UTC", "UTC", "2026-12-31", "2026-12-31T23:59:59.000Z"],
  ["summer time begins that day", LOS_ANGELES, "2026-03-08", "2026-03-09T06:59:59.000Z"],
  ["summer time ends that day", LOS_ANGELES, "2026-11-01", "2026-11-02T07:59:59.000Z"],
  ["summer time begins that day in Berlin", "Europe/Berlin", "2026-03-29", "2026-03-29T21:59:59.000Z"],
  ["summer time ends that day in Berlin", "Europe/Berlin", "2026-10-25", "2026-10-25T22:59:59.000Z"],
  ["the clock goes from 24:00 back to 23:00, so 23:59:59 comes twice", "Africa/Cairo", "2026-10-29", "2026-10-29T21:59:59.000Z"],
  ["the next day has no midnight", "America/Santiago", "2026-09-05", "2026-09-06T03:59:59.000Z"],
  ["the next day has two midnights", "America/Havana", "2026-10-31", "2026-11-01T03:59:59.000Z"],
] as const;
for (const [name, tz, day, moment] of DAYS) test(`a link is open until the day is over where it was set: ${name}`, async () => {
  const id = await freePage();
  await set(id, tz, day);
  assert.equal(await until(id), moment);
  for (let again = 0; again < 3; again++) {
    const form = await opened("a", tz, id);
    assert.equal(form.day, day);
    assert.ok((await form.save(again ? {} : { expiresAt: day })).ok);
    assert.equal(await until(id), moment, "saving again does not move it");
  }
});

test("slides' dialog does the same as a free page's", async () => {
  const id = await someSlides();
  await set(id, SHANGHAI, "2026-12-31");
  assert.equal(await until(id), "2026-12-31T15:59:59.000Z");
  assert.equal((await opened("b", LOS_ANGELES, id)).day, "2026-12-31");
});

for (const [from, setIn, seenIn, day, seen] of [
  ["Shanghai, by someone in Los Angeles", SHANGHAI, LOS_ANGELES, "2026-12-31", "2026-12-31"],
  ["Los Angeles, by someone in Shanghai, for whom it is another day", LOS_ANGELES, SHANGHAI, "2026-12-31", "2027-01-01"],
]) test(`a new password does not move the day set in ${from}`, async () => {
  const id = await freePage();
  await set(id, setIn, day);
  const moment = await until(id);
  const form = await opened("b", seenIn, id);
  assert.equal(form.day, seen);
  assert.ok((await form.save({ password: "mueller2026" })).ok);
  assert.ok((await linkOf(id)).passwordHash);
  assert.equal(await until(id), moment);
});

test("someone who picks another day gets the end of it where they are", async () => {
  const id = await freePage();
  await set(id, SHANGHAI, "2026-12-31");
  assert.ok((await (await opened("b", LOS_ANGELES, id)).save({ expiresAt: "2027-01-05" })).ok);
  assert.equal(await until(id), "2027-01-06T07:59:59.000Z");
});

test("a form opened in one time zone and saved in another means the days it showed", async () => {
  const id = await freePage();
  await set(id, LOS_ANGELES, "2026-12-31");
  const moment = await until(id);
  const form = await opened("a", SHANGHAI, id);
  assert.equal(form.day, "2027-01-01");
  assert.ok((await form.save({ requireEmail: "on" }, LOS_ANGELES)).ok);
  assert.equal(await until(id), moment);
  const saved = await form.save({ expiresAt: "2027-01-10" }, LOS_ANGELES);
  assert.ok(saved.ok, "nobody else changed it");
  assert.equal(await until(id), "2027-01-10T15:59:59.000Z");
  // the page is written again with this answer, in the zone they are in now
  assert.equal(saved.fields.expiresAt, (await opened("a", LOS_ANGELES, id)).day);
  await set(id, LOS_ANGELES, "2027-02-01");
  const late = await opened("a", SHANGHAI, id);
  await set(id, LOS_ANGELES, "2027-02-03");
  const told = await late.save({ expiresAt: "2027-02-20" }, LOS_ANGELES);
  assert.ok(!told.ok);
  assert.deepEqual(told.theirs, { expiresAt: "2027-02-04" }, "the other's day, as this form shows days");
});

test("a link without a day has none after other changes, and a day can be taken away anywhere", async () => {
  const id = await freePage();
  assert.ok((await (await opened("a", SHANGHAI, id)).save({ requireEmail: "on" })).ok);
  assert.equal(await until(id), null);
  assert.equal((await opened("b", LOS_ANGELES, id)).day, "");
  await set(id, LOS_ANGELES, "2026-12-31");
  assert.ok((await (await opened("b", SHANGHAI, id)).save({ expiresAt: "" })).ok);
  assert.equal(await until(id), null);
});

test("a day set before, which ended by the server's clock, is shown as the viewer's and with its time", async () => {
  const id = await freePage();
  await set(id, "UTC", "2026-12-30");
  await db.update(publications).set({ expiresAt: new Date("2026-12-31T23:59:59Z") }).where(eq(publications.deckId, id));
  const shanghai = await opened("a", SHANGHAI, id), losAngeles = await opened("b", LOS_ANGELES, id);
  assert.deepEqual([shanghai.day, losAngeles.day], ["2027-01-01", "2026-12-31"]);
  assert.match(shanghai.hint, /1 Jan, 07:59/);
  assert.match((await opened("a", SHANGHAI, id, "zh")).hint, /1\/1 07:59/);
  assert.match(losAngeles.hint, /31 Dec, 15:59/);
  assert.ok((await shanghai.save({ password: "mueller2026" })).ok);
  assert.equal(await until(id), "2026-12-31T23:59:59.000Z");
});

test("a day set before ends with that day where the viewer is once another day was saved in between", async () => {
  const id = await freePage();
  await set(id, "UTC", "2026-12-30");
  await db.update(publications).set({ expiresAt: new Date("2026-12-31T23:59:59Z") }).where(eq(publications.deckId, id));
  await set(id, SHANGHAI, "2027-01-01");
  assert.equal(await until(id), "2026-12-31T23:59:59.000Z", "the day it said already is no change");
  await set(id, SHANGHAI, "2027-01-02");
  await set(id, SHANGHAI, "2027-01-01");
  assert.equal(await until(id), "2027-01-01T15:59:59.000Z");
});

test("a day with a five-digit year, or that is none, is refused in words and changes nothing", async () => {
  const id = await freePage();
  await set(id, SHANGHAI, "2026-12-31");
  for (const lang of ["zh", "en"]) for (const day of ["20261-12-31", "0202-12-31", "2026-02-31", "soon"]) {
    const told = await (await opened("a", SHANGHAI, id, lang)).save({ expiresAt: day, requireEmail: "on" });
    assert.ok(!told.ok && told.error.code === "content.invalid", day);
  }
  assert.equal(await until(id), "2026-12-31T15:59:59.000Z");
  assert.equal((await linkOf(id)).requireEmail, false);
});

test("the last day the date field takes is saved, or refused in words where it ends in the year 10000 of UTC", async () => {
  const id = await freePage();
  const { max } = await opened("a", SHANGHAI, id);
  assert.equal(max, "9999-12-31");
  await set(id, SHANGHAI, max);
  assert.equal(await until(id), "9999-12-31T15:59:59.000Z");
  const other = await freePage();
  const told = await (await opened("a", LOS_ANGELES, other)).save({ expiresAt: max });
  assert.ok(!told.ok && told.error.code === "content.invalid");
});

test("the dialog says whose day it is, and gives a time only when the link does not end with the viewer's day", async () => {
  const id = await freePage();
  for (const lang of ["zh", "en"]) assert.match((await opened("a", SHANGHAI, id, lang)).hint, /按你所在的时区|in your time zone/);
  await set(id, SHANGHAI, "2026-12-31");
  assert.doesNotMatch((await opened("a", SHANGHAI, id)).hint, /\d/);
  assert.match((await opened("b", LOS_ANGELES, id)).hint, /31 Dec, 07:59/);
});

test("a form that does not say in which zone it showed its days is refused and changes nothing", async () => {
  const id = await freePage();
  await set(id, SHANGHAI, "2026-12-31");
  const edits = { expiresAt: { was: "2026-12-31", now: "2027-01-10" } };
  for (const sent of [[edits], ["Mars/Olympus", edits], [null, edits]]) {
    const { value } = await actAs("a", () => (pages.publishPage as (...args: unknown[]) => Promise<FormSaved>)(id, ...sent));
    assert.ok(value && !value.ok && value.error.code === "form.outdated");
  }
  assert.equal(await until(id), "2026-12-31T15:59:59.000Z");
});
