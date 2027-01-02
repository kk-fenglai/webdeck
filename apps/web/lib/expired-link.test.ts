// Past expiry dates cannot be newly set; already-expired links can still be updated without touching their date,
// and every editor/connector surface agrees with closedReason() instead of claiming an expired link can be opened.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { decks, deckVersions, members, orgs, publications, users } from "./db/schema";
import type { Edits, Fields, FormSaved } from "./form-edits";
import { closedReason } from "./gate";
import { resolveStudioQuery } from "./studio-kinds";

process.env.TZ = "UTC";
const SHANGHAI = "Asia/Shanghai", LOS_ANGELES = "America/Los_Angeles";

let panel: typeof import("../app/(studio)/slides/[id]/publish-panel").PublishPanel;
let pages: typeof import("../app/(admin)/pages/actions");
let slides: typeof import("../app/(admin)/slides/actions");
let connector: typeof import("./connector/pages");
let markNow: (id: string) => Promise<string>;
let orgRow: typeof orgs.$inferSelect;
let userRow: typeof users.$inferSelect;
let memberRow: typeof members.$inferSelect;

before(async () => {
  await migrated();
  ({ PublishPanel: panel } = await import("../app/(studio)/slides/[id]/publish-panel"));
  [pages, slides, connector] = await Promise.all([
    import("../app/(admin)/pages/actions"),
    import("../app/(admin)/slides/actions"),
    import("./connector/pages"),
  ]);
  const [{ publishMark }, { loadDeckData }] = await Promise.all([import("./slides/draft"), import("./slides/store")]);
  markNow = async (id) => publishMark((await deckOf(id)).markdown, await loadDeckData(id));
  [orgRow] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
  [userRow] = await db.insert(users).values({ id: "a", email: "a@example.com", name: "Lin" }).returning();
  [memberRow] = await db.insert(members).values({ orgId: "org", userId: "a", role: "admin" }).returning();
});

after(async () => {
  await (db as unknown as { $client?: { close?: () => Promise<void> } }).$client?.close?.();
});

const deckOf = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
const linkOf = async (id: string) => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];

async function makeProject(kind: "slides" | "page") {
  if (kind === "slides") {
    return (await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "slides", title: "Quote", lang: "en", theme: "vault", markdown: "# One\n" }).returning())[0].id;
  }
  const [{ id }] = await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "page", title: "Offer", lang: "en", markdown: "" }).returning();
  const [version] = await db.insert(deckVersions).values({ deckId: id, version: 1, markdown: "", html: "<!DOCTYPE html><html lang=en><title>Offer</title><p>Offer</p></html>", slides: 1, slideTitles: ["Offer"], createdBy: "a" }).returning();
  await db.update(decks).set({ currentVersionId: version.id }).where(eq(decks.id, id));
  return id;
}

type Props = { name?: string; fields?: Fields; save?: (edits: Edits) => Promise<FormSaved>; min?: string; max?: string; children?: unknown };
const find = (node: unknown, wanted: (p: Props) => boolean): Props | undefined => {
  if (Array.isArray(node)) return node.map((n) => find(n, wanted)).find(Boolean);
  const props = (node as { props?: Props } | null)?.props;
  return props && (wanted(props) ? props : find(props.children, wanted));
};
const textOf = (node: unknown): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  const props = (node as { props?: Props } | null)?.props;
  return props ? textOf(props.children) : "";
};

async function opened(id: string, tz: string, opts: { lang?: "zh" | "en"; published?: string; outdated?: boolean; canManage?: boolean } = {}) {
  const { lang = "zh", published, outdated = false, canManage = true } = opts;
  const deck = await deckOf(id);
  const mark = deck.kind === "page" ? "" : await markNow(id);
  const publish = deck.kind === "page" ? pages.publishPage.bind(null, id) : slides.publishSlides.bind(null, id, mark);
  const saveLink = deck.kind === "page" ? pages.savePageLink.bind(null, id) : slides.saveSlidesLink.bind(null, id);
  const { value } = await actAs("a", async () => panel({
    deck, pub: (await linkOf(id)) ?? null, outdated, placeholders: { total: 0, pages: [] }, published,
    actions: { publish, save: saveLink, revoke: async () => {} } as never, canManage,
  }), { cookies: { tz, lang } });
  const { fields, save } = find(value, (p) => !!p.save)!;
  const input = find(value, (p) => p.name === "expiresAt");
  return {
    day: fields!.expiresAt,
    min: input?.min,
    text: textOf(value),
    save: async (changes: Fields) =>
      (await actAs("a", () => save!(Object.fromEntries(Object.entries(changes).map(([name, v]) => [name, { was: fields![name], now: v }]))), { cookies: { tz, lang } })).value!,
  };
}

for (const kind of ["slides", "page"] as const) {
  test(`${kind}: a past expiry date is refused on first publish and when saving settings, and nothing is written`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T14:00:00Z") });
    const id = await makeProject(kind);
    const first = await opened(id, SHANGHAI);
    assert.equal(first.min, "2026-12-31");
    const refused = await first.save({ expiresAt: "2026-12-30", requireEmail: "on" });
    assert.ok(!refused.ok && refused.error.code === "expiry.past" && refused.field === "expiresAt", JSON.stringify(refused));
    assert.equal(await linkOf(id), undefined, "nothing was published");

    // today is allowed
    const ok = await (await opened(id, SHANGHAI)).save({ expiresAt: "2026-12-31" });
    assert.ok(ok.ok);
    assert.equal(closedReason(await linkOf(id)), null);

    // changing an existing live link to yesterday is refused and keeps previous values
    const again = await (await opened(id, SHANGHAI)).save({ expiresAt: "2026-12-30", requireEmail: "on" });
    assert.ok(!again.ok && again.error.code === "expiry.past" && again.field === "expiresAt", JSON.stringify(again));
    const link = await linkOf(id);
    assert.equal(link.expiresAt?.toISOString(), "2026-12-31T15:59:59.000Z");
    assert.equal(link.requireEmail, false);
  });

  test(`${kind}: an already-expired link can still be updated without changing its date, reports expired honestly, and reopens when cleared or extended`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T14:00:00Z") });
    const id = await makeProject(kind);
    assert.ok((await (await opened(id, SHANGHAI)).save({ expiresAt: "2026-12-31" })).ok);
    // simulate an old link that expired yesterday
    await db.update(publications).set({ expiresAt: new Date("2026-12-30T15:59:59.000Z") }).where(eq(publications.deckId, id));
    assert.equal(closedReason(await linkOf(id)), "expired");

    for (const [lang, expiredWord, openWord, liveWord] of [
      ["zh", "链接已过期", "拿到链接的人都能打开", "发布于 "],
      ["en", "Link expired", "Anyone with the link can open it", "Published "],
    ] as const) {
      for (const canManage of [true, false]) {
        const view = await opened(id, SHANGHAI, { lang, outdated: true, canManage });
        assert.ok(view.text.includes(expiredWord), `${kind} ${lang} ${canManage}: should say expired`);
        assert.ok(!view.text.includes(openWord), `${kind} ${lang} ${canManage}: must not say anyone can open`);
        assert.ok(!view.text.includes(liveWord), `${kind} ${lang} ${canManage}: must not say live`);
        if (canManage) assert.equal(view.min, undefined, "must not block untouched old date with HTML min");
      }
      // after saving/updating while still expired, banner reports expired truthfully and does not duplicate "链接已过期"
      const afterSave = await opened(id, SHANGHAI, { lang, published: "same" });
      assert.ok(afterSave.text.includes(lang === "zh" ? "链接已过期" : "expired"), `${kind} ${lang}: save banner must mention expired`);
      assert.ok(!afterSave.text.includes(openWord));
      assert.equal(afterSave.text.split(lang === "zh" ? "链接已过期" : "expired").length - 1, 1, "no duplicate expired status");
    }

    // saving other settings without touching expiresAt succeeds and preserves old date
    const saved = await (await opened(id, SHANGHAI)).save({ requireEmail: "on" });
    assert.ok(saved.ok, JSON.stringify(saved));
    assert.equal((await linkOf(id)).requireEmail, true);
    assert.equal((await linkOf(id)).expiresAt?.toISOString(), "2026-12-30T15:59:59.000Z");

    // changing to another past date is refused
    const bad = await (await opened(id, SHANGHAI)).save({ expiresAt: "2026-12-29" });
    assert.ok(!bad.ok && bad.error.code === "expiry.past" && bad.field === "expiresAt");

    // clearing expiresAt reopens the link (requireEmail is still on from above)
    assert.ok((await (await opened(id, SHANGHAI)).save({ expiresAt: "" })).ok);
    assert.equal(closedReason(await linkOf(id)), null);
    const cleared = (await opened(id, SHANGHAI)).text;
    assert.ok(cleared.includes("需要留邮箱才能查看") && !cleared.includes("链接已过期"));

    // expire again, then extend to a future date -> reopens
    await db.update(publications).set({ expiresAt: new Date("2026-12-30T15:59:59.000Z") }).where(eq(publications.deckId, id));
    assert.ok((await (await opened(id, SHANGHAI)).save({ expiresAt: "2027-01-10" })).ok);
    assert.equal(closedReason(await linkOf(id)), null);
    const extended = (await opened(id, SHANGHAI)).text;
    assert.ok(extended.includes("需要留邮箱才能查看") && !extended.includes("链接已过期"));
  });
}

test("cross-timezone: the same instant is today in Los Angeles and yesterday in Shanghai", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T20:00:00Z") });
  const shId = await makeProject("page");
  const shYesterday = await (await opened(shId, SHANGHAI)).save({ expiresAt: "2026-12-31" });
  assert.ok(!shYesterday.ok && shYesterday.error.code === "expiry.past", "2026-12-31 is yesterday in Shanghai");
  assert.ok((await (await opened(shId, SHANGHAI)).save({ expiresAt: "2027-01-01" })).ok, "2027-01-01 is today in Shanghai");

  const laId = await makeProject("page");
  assert.ok((await (await opened(laId, LOS_ANGELES)).save({ expiresAt: "2026-12-31" })).ok, "2026-12-31 is still today in Los Angeles");
  const laYesterday = await (await opened(laId, LOS_ANGELES)).save({ expiresAt: "2026-12-30" });
  assert.ok(!laYesterday.ok && laYesterday.error.code === "expiry.past", "2026-12-30 is yesterday in Los Angeles");
});

const BOUNDARIES = [
  ["around midnight in Shanghai", SHANGHAI, "2026-12-31", "2027-01-01", "2026-12-31T15:59:58Z", "2026-12-31T16:00:01Z"],
  ["DST spring forward in Los Angeles (23h day)", LOS_ANGELES, "2026-03-08", "2026-03-09", "2026-03-09T06:59:58Z", "2026-03-09T07:00:01Z"],
  ["DST fall back in Los Angeles (25h day)", LOS_ANGELES, "2026-11-01", "2026-11-02", "2026-11-02T07:59:58Z", "2026-11-02T08:00:01Z"],
  ["DST midnight fall back in Cairo (23:59:59 twice)", "Africa/Cairo", "2026-10-29", "2026-10-30", "2026-10-29T20:59:58Z", "2026-10-29T22:00:01Z"],
] as const;

for (const [name, tz, day, nextDay, beforeEnd, afterEnd] of BOUNDARIES) {
  test(`boundary ${name}: allowed just before end of day, refused just after`, async (t) => {
    const id = await makeProject("page");
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(beforeEnd) });
    assert.ok((await (await opened(id, tz)).save({ expiresAt: day })).ok, "just before end of day");

    t.mock.timers.setTime(Date.parse(afterEnd));
    const other = await makeProject("page");
    const refused = await (await opened(other, tz)).save({ expiresAt: day });
    assert.ok(!refused.ok && refused.error.code === "expiry.past", "just after end of day");
    assert.ok((await (await opened(other, tz)).save({ expiresAt: nextDay })).ok, "next day is now today");
  });
}

test("endsWithinDay: an old timestamp that expired earlier today still counts as expired and stays untouched on other edits", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T14:00:00Z") });
  const id = await makeProject("page");
  assert.ok((await (await opened(id, "UTC")).save({ expiresAt: "2026-12-31" })).ok);
  const earlierToday = new Date("2026-12-31T03:00:00.000Z");
  await db.update(publications).set({ expiresAt: earlierToday }).where(eq(publications.deckId, id));

  assert.equal(closedReason(await linkOf(id)), "expired");
  const view = await opened(id, "UTC");
  assert.equal(view.day, "2026-12-31");
  assert.ok(view.text.includes("链接已过期"));
  assert.ok(!view.text.includes("拿到链接的人都能打开"));

  assert.ok((await view.save({ requireEmail: "on" })).ok);
  assert.equal((await linkOf(id)).expiresAt?.toISOString(), earlierToday.toISOString(), "old timestamp preserved");
});

test("connector does not hand out an expired link as live, and says so on publishPage", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T14:00:00Z") });
  const m = { user: { ...userRow, email: userRow.email! }, org: orgRow, member: memberRow, role: "admin" as const };
  const id = await makeProject("page");
  assert.ok((await (await opened(id, SHANGHAI)).save({ expiresAt: "2026-12-31" })).ok);
  await db.update(publications).set({ expiresAt: new Date("2026-12-30T15:59:59.000Z") }).where(eq(publications.deckId, id));

  const listed = (await connector.listPages(m)).find((p) => p.id === id);
  assert.equal(listed?.public_url, null, "listPages omits expired link");
  const read = await connector.readPage(m, id, async () => false);
  assert.equal(read.public_url, null, "readPage omits expired link");
  const pub = await connector.publishPage(m, id);
  assert.equal((pub as { expired?: boolean }).expired, true, "publishPage flags expired");
  assert.match((pub as { note?: string }).note ?? "", /expired/i, "publishPage explains link is expired");
});

test("slides: updating an expired link does not leave a 'Published' studio notice after closing the dialog", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T14:00:00Z") });
  const id = await makeProject("slides");
  const first = await (await opened(id, SHANGHAI)).save({ expiresAt: "2026-12-31" });
  assert.ok(first.ok && first.to);
  const firstParams = Object.fromEntries(new URL(first.to, "http://x").searchParams);
  assert.equal(firstParams.published, "1");
  assert.deepEqual(resolveStudioQuery("slides", firstParams).notice, { key: "已发布" });

  // expire the link, then edit slides so publishing creates v2
  await db.update(publications).set({ expiresAt: new Date("2026-12-30T15:59:59.000Z") }).where(eq(publications.deckId, id));
  await db.update(decks).set({ markdown: "# Two\n" }).where(eq(decks.id, id));
  const updated = await (await opened(id, SHANGHAI, { outdated: true })).save({});
  assert.ok(updated.ok && updated.to);
  const params = Object.fromEntries(new URL(updated.to, "http://x").searchParams);
  assert.equal(params.published, "expired", "must not redirect with published=1 when link is expired");
  assert.equal(resolveStudioQuery("slides", params).notice, null, "closing dialog must not show Published notice");

  for (const [lang, expected] of [
    ["zh", "已更新，链接已过期。"],
    ["en", "Updated, but the link has expired."],
  ] as const) {
    const view = await opened(id, SHANGHAI, { lang, published: params.published });
    assert.ok(view.text.includes(expected), `${lang}: publish panel should still report updated-but-expired`);
    assert.doesNotMatch(view.text, /第 \d+ 版|\bv\d+\b/, `${lang}: must not show version numbers in publish panel`);
  }

  // Also verify live published banners (published="1", "updated", "same") never show version numbers
  await db.update(publications).set({ expiresAt: null }).where(eq(publications.deckId, id));
  for (const status of ["1", "updated", "same", undefined] as const) {
    for (const lang of ["zh", "en"] as const) {
      const view = await opened(id, SHANGHAI, { lang, published: status });
      assert.doesNotMatch(view.text, /第 \d+ 版|\bv\d+\b/, `${lang} published=${status}: must not show version numbers`);
    }
  }
});
