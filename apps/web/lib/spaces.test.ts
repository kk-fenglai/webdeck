import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";

import { db } from "./db";
import { decks, invites, knowledgeFiles, members, orgs, users } from "./db/schema";
import { requireLevel } from "./slides/permissions";
import { fileOf, isPersonal, membershipIn, membershipsOf, pickSpace, projectOf, spaceCookie, type SpaceUser } from "./spaces";
import { acceptInvite, createWorkspace, renamePersonalSpace } from "./workspace";

before(migrated);

let n = 0;
async function person(name: string): Promise<SpaceUser> {
  const [u] = await db.insert(users).values({ email: `p${++n}@example.com`, name }).returning();
  return { id: u.id, email: u.email!, name: u.name };
}
async function company(name: string): Promise<{ boss: SpaceUser; orgId: string }> {
  const boss = await person(`${name} boss`);
  await createWorkspace(boss.id, "", { kind: "company", name, publicName: name });
  return { boss, orgId: (await membershipsOf(boss))[0].org.id };
}
const deckIn = async (orgId: string, ownerId: string) =>
  (await db.insert(decks).values({ orgId, ownerId, kind: "slides", title: "t", lang: "en", theme: "vault", markdown: "# t" }).returning())[0];
const join = async (orgId: string, u: SpaceUser, role: "admin" | "rep" = "rep") => {
  const token = `invite-${++n}`;
  await db.insert(invites).values({ orgId, email: u.email, role, token });
  return acceptInvite(u.id, token, "");
};

/** Someone with work in their personal space who then joined a company as a rep. */
async function inBoth() {
  const u = await person("Lin Wei");
  await createWorkspace(u.id, "", { kind: "personal", lang: "en" });
  const personal = (await membershipsOf(u))[0].org.id;
  const own = await deckIn(personal, u.id);
  const { boss, orgId } = await company("Kaiyue");
  assert.equal(await join(orgId, u), orgId);
  return { u, personal, own, boss, orgId };
}

test("someone with work of their own who joins a company belongs to both, and sees the company until they choose", async () => {
  const { u, personal, orgId } = await inBoth();
  const spaces = await membershipsOf(u);
  assert.deepEqual(spaces.map((m) => m.org.id), [orgId, personal]);
  assert.deepEqual(spaces.map(isPersonal), [false, true]);
  assert.equal(pickSpace(spaces, undefined)?.org.id, orgId);
  assert.equal(pickSpace(spaces, spaceCookie(u.id, personal))?.org.id, personal);
  assert.equal(pickSpace(spaces, spaceCookie(u.id, orgId))?.org.id, orgId);
});

test("an unused personal space still gives way to the company", async () => {
  const u = await person("New");
  await createWorkspace(u.id, "", { kind: "personal", lang: "en" });
  const { orgId } = await company("Solo");
  await join(orgId, u);
  assert.deepEqual((await membershipsOf(u)).map((m) => m.org.id), [orgId]);
});

test("of several companies the one joined last comes first, and equal dates still have one order", async () => {
  const u = await person("Busy");
  const [a, b, c] = [await company("A"), await company("B"), await company("C")];
  const at = (day: number) => new Date(Date.UTC(2026, 0, day));
  await db.insert(members).values([
    { orgId: a.orgId, userId: u.id, createdAt: at(2) }, { orgId: b.orgId, userId: u.id, createdAt: at(1) }, { orgId: c.orgId, userId: u.id, createdAt: at(2) },
  ]);
  assert.deepEqual((await membershipsOf(u)).map((m) => m.org.id), [...[a.orgId, c.orgId].sort(), b.orgId]);
});

test("a cookie that names a space the user is not in, or was set by someone else, chooses nothing", async () => {
  const { u, personal, orgId, boss } = await inBoth();
  const other = await company("Other");
  const spaces = await membershipsOf(u);
  for (const forged of [spaceCookie(u.id, other.orgId), spaceCookie(boss.id, personal), personal, "", "."]) {
    assert.equal(pickSpace(spaces, forged)?.org.id, orgId, forged);
  }
});

test("a space the user is not in gives no membership, whatever is sent as its id", async () => {
  const { u } = await inBoth();
  const other = await company("Other");
  for (const id of [other.orgId, "", "nope", null, undefined, 1, {}, [other.orgId]]) assert.equal(await membershipIn(u, id), null);
});

test("each space has its own role: admin of the personal space, rep in the company", async () => {
  const { u, personal, orgId } = await inBoth();
  assert.equal((await membershipIn(u, personal))?.member.role, "admin");
  assert.equal((await membershipIn(u, orgId))?.member.role, "rep");
});

test("a project opens with the membership of the space it belongs to", async () => {
  const { u, personal, own, orgId, boss } = await inBoth();
  const theirs = await deckIn(orgId, boss.id);
  const mine = await projectOf(u, own.id);
  assert.deepEqual([mine?.org.id, mine?.member.role, mine?.deck.id], [personal, "admin", own.id]);
  const shared = await projectOf(u, theirs.id);
  assert.deepEqual([shared?.org.id, shared?.member.role], [orgId, "rep"]);
});

test("being admin of a personal space gives nothing on a colleague's private project", async () => {
  const { u, orgId, boss } = await inBoth();
  const [hidden] = await db.update(decks).set({ visibility: "private" }).where(eq(decks.id, (await deckIn(orgId, boss.id)).id)).returning();
  const p = await projectOf(u, hidden.id);
  await assert.rejects(requireLevel(u.id, p!.org.id, hidden, "view"), /forbidden/);
});

test("projects and files of a space the user is not in are not found", async () => {
  const { u, own, personal, boss } = await inBoth();
  assert.equal(await projectOf(boss, own.id), null);
  const [file] = await db.insert(knowledgeFiles).values({ orgId: personal, name: "a.txt", kind: "text", size: 1, uploadedBy: u.id }).returning();
  assert.equal((await fileOf(u, file.id))?.id, file.id);
  assert.equal(await fileOf(boss, file.id), null);
});

test("someone removed from the company is back in their own space, and the company's projects are gone", async () => {
  const { u, personal, orgId, boss } = await inBoth();
  const theirs = await deckIn(orgId, boss.id);
  const chosen = spaceCookie(u.id, orgId);
  await db.delete(members).where(and(eq(members.orgId, orgId), eq(members.userId, u.id)));
  assert.equal(pickSpace(await membershipsOf(u), chosen)?.org.id, personal);
  assert.equal(await membershipIn(u, orgId), null);
  assert.equal(await projectOf(u, theirs.id), null);
});

test("an invite works once", async () => {
  const { orgId } = await company("Once");
  const [first, second] = [await person("First"), await person("Second")];
  // open to any address, so that being used is all that stops the second
  await db.insert(invites).values({ orgId, email: first.email, role: "rep", token: "once", anyEmail: true });
  assert.equal(await acceptInvite(first.id, "once", ""), orgId);
  assert.equal(await acceptInvite(second.id, "once", ""), null);
  assert.deepEqual(await membershipsOf(second), []);
});

test("a new name signs the person's own space, and no company", async () => {
  const { u, personal, orgId } = await inBoth();
  await renamePersonalSpace(db, u.id, "Lin W.");
  const nameOf = async (id: string) => (await db.select({ name: orgs.name }).from(orgs).where(eq(orgs.id, id)))[0].name;
  assert.deepEqual([await nameOf(personal), await nameOf(orgId)], ["Lin W.", "Kaiyue"]);
});
