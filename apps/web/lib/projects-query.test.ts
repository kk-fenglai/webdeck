import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { senderOf } from "./author";
import { db } from "./db";
import { deckCharts, decks, deckValues, deckVersions, members, orgs, publications, users, visitors, visits } from "./db/schema";
import { loadProjects, withOpens } from "./projects-query";
import { createPageVersion, publishDeck, revokePublication } from "./publish";
import { hasUnpublishedChanges } from "./slides/live";
import type { Membership } from "./tenant";

before(async () => {
  await migrated();
});

async function setup() {
  await db.execute(sql`truncate users, orgs cascade`);
  const [user] = await db.insert(users).values({ id: "u1", email: "u1@example.com", name: "Lin" }).returning();
  const [org] = await db.insert(orgs).values({ id: "o1", slug: "o1", name: "Acme", brand: { companyName: "Acme Corp" } }).returning();
  const [member] = await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" }).returning();
  const membership = { user, org, member } as unknown as Membership;
  return { user, org, membership };
}

/** Ground-truth outdated check computed directly from full DB rows (what the studio uses). */
async function studioOutdated(deckId: string): Promise<boolean> {
  const [deck] = await db.select().from(decks).where(eq(decks.id, deckId));
  const [org] = await db.select().from(orgs).where(eq(orgs.id, deck.orgId));
  const [pub] = await db.select().from(publications).where(eq(publications.deckId, deckId));
  const [live] = await db.select().from(deckVersions).where(eq(deckVersions.id, pub.versionId));
  const company = senderOf(org) ?? "Allpage";
  if (deck.kind === "slides") {
    const vals = await db.select().from(deckValues).where(eq(deckValues.deckId, deckId));
    const charts = await db.select().from(deckCharts).where(eq(deckCharts.deckId, deckId));
    const data = {
      values: Object.fromEntries(vals.map((r) => [r.key, r.data])),
      charts: Object.fromEntries(charts.map((r) => [r.key, r.data])),
    };
    return hasUnpublishedChanges(
      { kind: "slides", title: deck.title, theme: deck.theme, customerName: deck.customerName, company, brand: org.brand, markdown: deck.markdown, data },
      { versionId: live.id, markdown: live.markdown, html: live.html, data: live.data },
    );
  }
  const [cur] = deck.currentVersionId
    ? await db.select().from(deckVersions).where(eq(deckVersions.id, deck.currentVersionId))
    : [];
  return hasUnpublishedChanges(
    { kind: "page", title: deck.title, html: cur?.html ?? "", company },
    { versionId: live.id, html: live.html, slideTitles: live.slideTitles },
  );
}

test("withOpens matches studio outdated status across slides, free pages, edits, reverts, metadata changes, and visits", async () => {
  const { user, org, membership } = await setup();

  // 1. Slides: up to date + visits
  const [sClean] = await db.insert(decks).values({ id: "s-clean", orgId: org.id, ownerId: user.id, kind: "slides", title: "Clean Deck", lang: "zh-CN", theme: "vault", markdown: "# 标题\n\n正文\n" }).returning();
  const pubClean = await publishDeck(sClean, org, user.id);
  const [vis] = await db.insert(visitors).values({ publicationId: pubClean.id, vid: "v1" }).returning();
  await db.insert(visits).values([{ id: "sid-1", visitorId: vis.id, publicationId: pubClean.id }, { id: "sid-2", visitorId: vis.id, publicationId: pubClean.id }]);

  // 2. Slides: markdown edited
  const [sMd] = await db.insert(decks).values({ id: "s-md", orgId: org.id, ownerId: user.id, kind: "slides", title: "Edited MD", lang: "zh-CN", theme: "vault", markdown: "# V1\n" }).returning();
  await publishDeck(sMd, org, user.id);
  await db.update(decks).set({ markdown: "# V2\n" }).where(eq(decks.id, sMd.id));

  // 3. Slides: customer renamed
  const [sCust] = await db.insert(decks).values({ id: "s-cust", orgId: org.id, ownerId: user.id, kind: "slides", title: "Customer", customerName: "Alpha", lang: "zh-CN", theme: "vault", markdown: "# Hi\n" }).returning();
  await publishDeck(sCust, org, user.id);
  await db.update(decks).set({ customerName: "Beta" }).where(eq(decks.id, sCust.id));

  // 4. Slides: data value edited
  const [sData] = await db.insert(decks).values({ id: "s-data", orgId: org.id, ownerId: user.id, kind: "slides", title: "Data", lang: "zh-CN", theme: "vault", markdown: "# {{rev}}\n" }).returning();
  await db.insert(deckValues).values({ deckId: sData.id, key: "rev", data: { key: "rev", label: "Revenue", value: "100", source: null, edited: null } });
  await publishDeck(sData, org, user.id);
  await db.update(deckValues).set({ data: { key: "rev", label: "Revenue", value: "200", source: null, edited: null } }).where(eq(deckValues.deckId, sData.id));

  // 5. Free page: up to date (currentVersionId === liveVersionId)
  const [pClean] = await db.insert(decks).values({ id: "p-clean", orgId: org.id, ownerId: user.id, kind: "page", title: "Clean Page", lang: "zh-CN", theme: "vault", markdown: "" }).returning();
  const pCleanV1 = await createPageVersion(pClean, "<!doctype html><html><head><title>Clean Page</title></head><body><p>v1</p></body></html>", user.id, "", null);
  await publishDeck({ ...pClean, currentVersionId: pCleanV1.versionId }, org, user.id);

  // 6. Free page: edited to new version with different HTML
  const [pEdit] = await db.insert(decks).values({ id: "p-edit", orgId: org.id, ownerId: user.id, kind: "page", title: "Edited Page", lang: "zh-CN", theme: "vault", markdown: "" }).returning();
  const pEditV1 = await createPageVersion(pEdit, "<!doctype html><html><head><title>Edited Page</title></head><body><p>v1</p></body></html>", user.id, "", null);
  await publishDeck({ ...pEdit, currentVersionId: pEditV1.versionId }, org, user.id);
  await createPageVersion({ ...pEdit, currentVersionId: pEditV1.versionId }, "<!doctype html><html><head><title>Edited Page</title></head><body><p>v2</p></body></html>", user.id, "", pEditV1.versionId);

  // 7. Free page: new version written with identical HTML (reverted back to original content)
  const [pRevert] = await db.insert(decks).values({ id: "p-revert", orgId: org.id, ownerId: user.id, kind: "page", title: "Reverted Page", lang: "zh-CN", theme: "vault", markdown: "" }).returning();
  const revertHtml = "<!doctype html><html><head><title>Reverted Page</title></head><body><p>same</p></body></html>";
  const pRevV1 = await createPageVersion(pRevert, revertHtml, user.id, "", null);
  await publishDeck({ ...pRevert, currentVersionId: pRevV1.versionId }, org, user.id);
  await createPageVersion({ ...pRevert, currentVersionId: pRevV1.versionId }, revertHtml, user.id, "", pRevV1.versionId);

  // 8. Free page: renamed after publish
  const [pRename] = await db.insert(decks).values({ id: "p-rename", orgId: org.id, ownerId: user.id, kind: "page", title: "Old Name", lang: "zh-CN", theme: "vault", markdown: "" }).returning();
  const pRenV1 = await createPageVersion(pRename, "<!doctype html><html><head><title>Old Name</title></head><body><p>hi</p></body></html>", user.id, "", null);
  await publishDeck({ ...pRename, currentVersionId: pRenV1.versionId }, org, user.id);
  await db.update(decks).set({ title: "New Name" }).where(eq(decks.id, pRename.id));

  // 9. Revoked and draft projects must not be marked outdated
  const [pRevoked] = await db.insert(decks).values({ id: "p-revoked", orgId: org.id, ownerId: user.id, kind: "page", title: "Revoked", lang: "zh-CN", theme: "vault", markdown: "" }).returning();
  const pRvkV1 = await createPageVersion(pRevoked, "<!doctype html><html><body>hi</body></html>", user.id, "", null);
  await publishDeck({ ...pRevoked, currentVersionId: pRvkV1.versionId }, org, user.id);
  await revokePublication(pRevoked.id);
  await db.insert(decks).values({ id: "p-draft", orgId: org.id, ownerId: user.id, kind: "page", title: "Draft", lang: "zh-CN", theme: "vault", markdown: "" });

  const cards = await withOpens(await loadProjects(membership));
  const byId = new Map(cards.map((c) => [c.id, c]));

  assert.equal(byId.get("s-clean")!.opens, 2);
  assert.equal(byId.get("s-clean")!.outdated, false);
  assert.equal(byId.get("s-md")!.outdated, true);
  assert.equal(byId.get("s-cust")!.outdated, true);
  assert.equal(byId.get("s-data")!.outdated, true);
  assert.equal(byId.get("p-clean")!.outdated, false);
  assert.equal(byId.get("p-edit")!.outdated, true);
  assert.equal(byId.get("p-revert")!.outdated, false);
  assert.equal(byId.get("p-rename")!.outdated, true);
  assert.equal(byId.get("p-revoked")!.outdated, undefined);
  assert.equal(byId.get("p-draft")!.outdated, undefined);

  for (const id of ["s-clean", "s-md", "s-cust", "s-data", "p-clean", "p-edit", "p-revert", "p-rename"]) {
    assert.equal(byId.get(id)!.outdated, await studioOutdated(id), `card and studio must agree for ${id}`);
  }
});

test("withOpens matches studio for legacy free page whose <title> contains raw <", async () => {
  const { user, org, membership } = await setup();
  const [pLegacy] = await db.insert(decks).values({ id: "p-legacy-lt", orgId: org.id, ownerId: user.id, kind: "page", title: "Initial", lang: "zh-CN", theme: "vault", markdown: "" }).returning();
  const html = "<!doctype html><html><head><title>A < B 报价</title></head><body><p>ok</p></body></html>";
  const v1 = await createPageVersion(pLegacy, html, user.id, "", null);
  await publishDeck({ ...pLegacy, currentVersionId: v1.versionId }, org, user.id);
  // Simulate a pre-migration published version that only recorded slideTitles[0] (saved), not slideTitles[1] (published)
  await db.update(deckVersions).set({ slideTitles: ["Initial"] }).where(eq(deckVersions.id, v1.versionId));
  // User renamed the deck to match its <title> containing '<'
  await db.update(decks).set({ title: "A < B 报价" }).where(eq(decks.id, pLegacy.id));

  const cards = await withOpens(await loadProjects(membership));
  const card = cards.find((c) => c.id === "p-legacy-lt")!;
  const studio = await studioOutdated("p-legacy-lt");
  assert.equal(studio, false, "studio reads <title>A < B 报价</title> and sees no unpublished change");
  assert.equal(card.outdated, studio, "home card must agree with studio when legacy free page <title> contains <");
});
