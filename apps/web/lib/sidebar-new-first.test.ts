// Sidebar "New" first, "Recent" merged into "My projects", and per-user activity sorting.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { unstable_getResponseFromNextConfig as answerOf } from "next/experimental/testing/server";
import { sql } from "drizzle-orm";
import nextConfig from "../next.config";
import { db } from "./db";
import { deckPermissions, decks, members, orgs, users } from "./db/schema";
import { openStudio } from "./editor-url";
import { recordEdit, recordOpen } from "./project-activity";
import { updatePage } from "./connector/pages";
import { loadProjects } from "./projects-query";
import { selectProjects } from "./projects";
import { safeNext } from "./next-path";

let homePage: typeof import("../app/(admin)/home/page");
let slidesPage: typeof import("../app/(admin)/slides/page");
let recentMoved: string | null = null;

before(async () => {
  recentMoved = (await answerOf({ url: "http://localhost:3000/recent", nextConfig })).headers.get("location");
  await migrated();
  homePage = await import("../app/(admin)/home/page");
  slidesPage = await import("../app/(admin)/slides/page");
});

beforeEach(async () => {
  await db.execute(sql`truncate users, orgs cascade`);
  await db.insert(users).values([
    { id: "alice", name: "Alice", email: "alice@example.com" },
    { id: "bob", name: "Bob", email: "bob@example.com" },
    { id: "outsider", name: "Outsider", email: "outsider@example.com" },
  ]);
  await db.insert(orgs).values({ id: "org1", slug: "org1", name: "Sample Co" });
  await db.insert(members).values([
    { orgId: "org1", userId: "alice", role: "rep" as const },
    { orgId: "org1", userId: "bob", role: "rep" as const },
  ]);
});

const find = (node: ReactNode, name: string): ReactElement<Record<string, unknown>> | undefined => {
  for (const n of Children.toArray(node)) if (isValidElement<Record<string, unknown>>(n)) {
    const found = typeof n.type === "function" && n.type.name === name ? n : find(n.props.children as ReactNode, name);
    if (found) return found;
  }
};

test("after sign-in, landing on /home shows only the New page composer with no project list", async () => {
  assert.equal(safeNext(undefined), "/home");
  for (const [lang, expectedTitle] of [["zh", "新建"], ["en", "New"]] as const) {
    const { value } = await actAs("alice", async () => {
      const props = { searchParams: Promise.resolve({}) };
      const tree = await homePage.default(props);
      const meta = await homePage.generateMetadata(props);
      return { metaTitle: meta.title, hasComposer: !!find(tree, "Composer"), hasGrid: !!find(tree, "ProjectGrid"), hasFilters: !!find(tree, "ProjectFilters") };
    }, { cookies: { lang } });
    assert.deepEqual(value, { metaTitle: expectedTitle, hasComposer: true, hasGrid: false, hasFilters: false }, lang);
  }
});

test("mine and shared pages show project list and filters without the top composer", async () => {
  for (const view of ["mine", "shared"] as const) {
    const { value } = await actAs("alice", async () => {
      const props = { searchParams: Promise.resolve({ view }) };
      const tree = await homePage.default(props);
      return { hasComposer: !!find(tree, "Composer"), hasGrid: !!find(tree, "ProjectGrid"), hasFilters: !!find(tree, "ProjectFilters") };
    });
    assert.deepEqual(value, { hasComposer: false, hasGrid: true, hasFilters: true }, view);
  }
});

test("old Recent URLs redirect to My projects without 404, preserving filters", async () => {
  const r1 = await actAs("alice", () => homePage.default({ searchParams: Promise.resolve({ view: "recent" }) }));
  assert.ok(r1.to);
  assert.equal(`${r1.to.pathname}${r1.to.search}`, "/home?view=mine");

  const r2 = await actAs("alice", () => homePage.default({ searchParams: Promise.resolve({ view: "recent", type: "slides" }) }));
  assert.ok(r2.to);
  assert.equal(`${r2.to.pathname}${r2.to.search}`, "/home?view=mine&type=slides");

  const r3 = await actAs("alice", () => slidesPage.default({ searchParams: Promise.resolve({ period: "2026-Q3" }) }));
  assert.ok(r3.to);
  assert.equal(`${r3.to.pathname}${r3.to.search}`, "/home?view=mine&type=slides&period=2026-Q3");

  assert.ok(recentMoved, "/recent should redirect");
  const u = new URL(recentMoved!);
  assert.equal(u.pathname + u.search, "/home?view=mine");
});

test("activity recording failures never throw or block callers", async () => {
  await assert.doesNotReject(() => recordOpen("alice", "non-existent-deck-id"));
  await assert.doesNotReject(() => recordEdit("alice", "non-existent-deck-id"));
});

test("legacy projects without personal activity fall back to decks.updatedAt, and opening an older project moves it to #1 in mine and shared without affecting other users", async () => {
  const t1 = new Date("2026-01-01T00:00:00Z");
  const t2 = new Date("2026-01-02T00:00:00Z");
  const t3 = new Date("2026-01-03T00:00:00Z");
  const t4 = new Date("2026-01-04T00:00:00Z");

  const [aOld, aNew, bOld, bNew] = await db.insert(decks).values([
    { orgId: "org1", ownerId: "alice", title: "Alice Old", kind: "slides", markdown: "# Old", updatedAt: t1 },
    { orgId: "org1", ownerId: "alice", title: "Alice New", kind: "slides", markdown: "# New", updatedAt: t2 },
    { orgId: "org1", ownerId: "bob", title: "Bob Old", kind: "slides", markdown: "# Bob Old", visibility: "org", updatedAt: t3 },
    { orgId: "org1", ownerId: "bob", title: "Bob New", kind: "slides", markdown: "# Bob New", visibility: "org", updatedAt: t4 },
  ]).returning();

  const aliceM = { user: { id: "alice", name: "Alice", email: "alice@example.com" }, org: { id: "org1", name: "Sample Co", slug: "org1", brand: {}, settings: {} }, member: { id: "m1", orgId: "org1", userId: "alice", role: "rep" as const } };
  const bobM = { user: { id: "bob", name: "Bob", email: "bob@example.com" }, org: { id: "org1", name: "Sample Co", slug: "org1", brand: {}, settings: {} }, member: { id: "m2", orgId: "org1", userId: "bob", role: "rep" as const } };

  // Fallback sorting: decks.updatedAt desc
  const beforeAlice = await loadProjects(aliceM as never);
  assert.deepEqual(selectProjects(beforeAlice, "mine", "alice", {}).map((c) => c.id), [aNew.id, aOld.id]);
  assert.deepEqual(selectProjects(beforeAlice, "shared", "alice", {}).map((c) => c.id), [bNew.id, bOld.id]);

  // Alice opens her older project and Bob's older shared project
  await actAs("alice", () => openStudio(aOld.id, "slides"));
  await actAs("alice", () => openStudio(bOld.id, "slides"));

  const afterAlice = await loadProjects(aliceM as never);
  assert.deepEqual(selectProjects(afterAlice, "mine", "alice", {}).map((c) => c.id), [aOld.id, aNew.id], "opened own old project moves to #1");
  assert.deepEqual(selectProjects(afterAlice, "shared", "alice", {}).map((c) => c.id), [bOld.id, bNew.id], "opened shared old project moves to #1");

  // Bob's order is completely unaffected by Alice's opens
  const afterBob = await loadProjects(bobM as never);
  assert.deepEqual(selectProjects(afterBob, "mine", "bob", {}).map((c) => c.id), [bNew.id, bOld.id], "Bob's own list unaffected by Alice opening Bob's project");

  // Editing via MCP updates lastEditedAt and moves that project to #1 even ahead of a recently opened project
  await new Promise((r) => setTimeout(r, 15));
  await updatePage(aliceM as never, { id: aNew.id, revision: t2.toISOString(), slides: ["# Edited via MCP"] });
  const afterMcp = await loadProjects(aliceM as never);
  assert.deepEqual(selectProjects(afterMcp, "mine", "alice", {}).map((c) => c.id), [aNew.id, aOld.id], "MCP edit moves edited project ahead of earlier opened project");
});

test("unauthorized user opening a project does not record activity", async () => {
  const [priv] = await db.insert(decks).values({
    orgId: "org1", ownerId: "alice", title: "Private", kind: "slides", visibility: "private", markdown: "# Secret",
  }).returning();

  await assert.rejects(() => actAs("bob", () => openStudio(priv.id, "slides")), /NEXT_HTTP_ERROR_FALLBACK;404/);
  // Also grant bob permission later and verify bob has no prior open recorded
  await db.insert(deckPermissions).values({ deckId: priv.id, principalKind: "user", principalId: "bob", level: "view" });
  const [newer] = await db.insert(decks).values({
    orgId: "org1", ownerId: "alice", title: "Newer", kind: "slides", visibility: "org", markdown: "# Newer", updatedAt: new Date(Date.now() + 60_000),
  }).returning();
  const bobM = { user: { id: "bob", name: "Bob", email: "bob@example.com" }, org: { id: "org1", name: "Sample Co", slug: "org1", brand: {}, settings: {} }, member: { id: "m2", orgId: "org1", userId: "bob", role: "rep" as const } };
  const bobCards = await loadProjects(bobM as never);
  assert.deepEqual(selectProjects(bobCards, "shared", "bob", {}).map((c) => c.id), [newer.id, priv.id]);
});
