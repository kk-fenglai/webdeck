// Concurrent suspend and AI lock acquisition on several connections of a real Postgres.
import { atOnce, migrated, skip } from "./db/real-postgres";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

let db: typeof import("./db").db;
let schema: typeof import("./db/schema");
let suspendUser: typeof import("./account-status").suspendUser;
let takeLock: typeof import("./pages/lock").takeLock;
let startGeneration: typeof import("./connector/generation").startGeneration;
let createWorkspace: typeof import("./workspace").createWorkspace;
let acceptInvite: typeof import("./workspace").acceptInvite;
let publishReportAs: typeof import("./slides/publishing").publishReportAs;

const ACTOR = { id: "admin-1", email: "admin@example.com", name: "Admin", sessionVersion: 1, loginId: "login-1" };
let n = 0;

before(async () => {
  if (skip) return;
  await migrated();
  [{ db }, schema, { suspendUser }, { takeLock }, { startGeneration }, { createWorkspace, acceptInvite }, { publishReportAs }] = await Promise.all([
    import("./db"),
    import("./db/schema"),
    import("./account-status"),
    import("./pages/lock"),
    import("./connector/generation"),
    import("./workspace"),
    import("./slides/publishing"),
  ]);
});

async function seedTarget() {
  const id = `u-${++n}`, orgId = `org-${n}`, deckId = `deck-${n}`;
  const [user] = await db.insert(schema.users).values({ id, email: `${id}@example.com`, emailVerified: new Date() }).returning();
  const [org] = await db.insert(schema.orgs).values({ id: orgId, name: `Org ${n}`, slug: `org-${n}` }).returning();
  const [member] = await db.insert(schema.members).values({ id: `m-${n}`, orgId, userId: id, role: "admin" }).returning();
  await db.insert(schema.decks).values({ id: deckId, orgId, ownerId: id, kind: "page", title: "Test", lang: "zh-CN" });
  const caller = { org, member, user: { id: user.id, email: user.email!, name: user.name }, role: "admin" as const, scope: "company" as const };
  return { id, orgId, deckId, caller };
}

beforeEach(async () => {
  if (skip) return;
  process.env.SITE_ADMIN_EMAILS = "admin@example.com";
  process.env.OPENAI_API_KEY = "test-key";
});

test("two concurrent suspendUser calls succeed once, return 409 conflict once, and write one audit log", { skip }, async () => {
  const { id } = await seedTarget();
  const settled = await atOnce(
    "select 1 from users where id = $1 for update",
    [id],
    [
      () => suspendUser(ACTOR, id, "Concurrent reason A"),
      () => suspendUser(ACTOR, id, "Concurrent reason B"),
    ],
  );
  const statuses = settled.map((r) => {
    assert.equal(r.status, "fulfilled");
    return r.value.status;
  }).sort();
  assert.deepEqual(statuses, ["already_suspended", "ok"]);

  const logs = await db.select().from(schema.siteAdminLogs).where(eq(schema.siteAdminLogs.targetUserId, id));
  assert.equal(logs.length, 1);
  assert.equal(logs[0].action, "suspend");
});

test("concurrent suspendUser and takeLock never leave an active lock on a suspended user", { skip }, async () => {
  const { id, deckId } = await seedTarget();
  const settled = await atOnce<unknown>(
    "select 1 from users where id = $1 for update",
    [id],
    [
      () => suspendUser(ACTOR, id, "Race with page lock"),
      () => takeLock(deckId, id, { renew: false }),
    ],
  );
  const [susRes, lockRes] = settled;
  assert.equal(susRes.status, "fulfilled");
  assert.equal(lockRes.status, "fulfilled");
  assert.equal((susRes.value as { status: string }).status, "ok");

  const [u] = await db.select({ suspendedAt: schema.users.suspendedAt }).from(schema.users).where(eq(schema.users.id, id));
  const [d] = await db.select({ lockedBy: schema.decks.lockedBy }).from(schema.decks).where(eq(schema.decks.id, deckId));
  assert.notEqual(u.suspendedAt, null);
  assert.equal(d.lockedBy, null, "suspended user must never retain an active deck lock");
});

test("takeLock waiting on FOR SHARE sees suspended_at immediately when suspend commits", { skip }, async () => {
  const { id, deckId } = await seedTarget();
  const settled = await atOnce(
    "update users set suspended_at = now(), suspended_reason = 'committed before lock' where id = $1",
    [id],
    [() => takeLock(deckId, id, { renew: false })],
  );
  assert.equal(settled[0].status, "fulfilled");
  assert.equal(settled[0].value, null);
  const [d] = await db.select({ lockedBy: schema.decks.lockedBy }).from(schema.decks).where(eq(schema.decks.id, deckId));
  assert.equal(d.lockedBy, null);
});

test("concurrent suspendUser and connector startGeneration never leave an active lock on a suspended user", { skip }, async () => {
  const { id, caller } = await seedTarget();
  const settled = await atOnce<unknown>(
    "select 1 from users where id = $1 for update",
    [id],
    [
      () => suspendUser(ACTOR, id, "Race with connector generation"),
      () => startGeneration(caller, { user_agreed: true, kind: "page", title: "Race", instruction: "Go" }, () => {}),
    ],
  );
  const [susRes] = settled;
  assert.equal(susRes.status, "fulfilled");
  assert.equal((susRes.value as { status: string }).status, "ok");

  const [u] = await db.select({ suspendedAt: schema.users.suspendedAt }).from(schema.users).where(eq(schema.users.id, id));
  assert.notEqual(u.suspendedAt, null);
  const lockedDecks = await db.select({ id: schema.decks.id }).from(schema.decks).where(eq(schema.decks.lockedBy, id));
  assert.equal(lockedDecks.length, 0, "suspended user must never retain an active connector lock");
});

test("connector startGeneration waiting on FOR SHARE sees suspended_at immediately when suspend commits", { skip }, async () => {
  const { id, caller } = await seedTarget();
  const settled = await atOnce(
    "update users set suspended_at = now(), suspended_reason = 'committed before connector' where id = $1",
    [id],
    [() => startGeneration(caller, { user_agreed: true, kind: "page", title: "Blocked", instruction: "No" }, () => {})],
  );
  assert.equal(settled[0].status, "rejected");
  const lockedDecks = await db.select({ id: schema.decks.id }).from(schema.decks).where(eq(schema.decks.lockedBy, id));
  assert.equal(lockedDecks.length, 0);
});

test("createWorkspace waiting on user row lock sees suspended_at immediately when suspend commits", { skip }, async () => {
  const id = `u-ws-${++n}`;
  await db.insert(schema.users).values({ id, email: `${id}@example.com`, name: "Original", emailVerified: new Date() });
  const settled = await atOnce(
    "update users set suspended_at = now(), suspended_reason = 'committed before workspace' where id = $1",
    [id],
    [() => createWorkspace(id, "Renamed", { kind: "company", name: "Blocked Workspace", publicName: "Blocked Workspace" })],
  );
  assert.equal(settled[0].status, "fulfilled");
  assert.equal(settled[0].value, false);
  const memberships = await db.select().from(schema.members).where(eq(schema.members.userId, id));
  assert.equal(memberships.length, 0);
  const [u] = await db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, id));
  assert.equal(u.name, "Original");
});

test("acceptInvite waiting on user row lock sees suspended_at immediately when suspend commits", { skip }, async () => {
  const id = `u-inv-${++n}`, orgId = `org-inv-${n}`, token = `tok-inv-${n}`;
  const email = `${id}@example.com`;
  await db.insert(schema.users).values({ id, email, name: "Invitee", emailVerified: new Date() });
  await db.insert(schema.orgs).values({ id: orgId, name: `Inv Org ${n}`, slug: `inv-org-${n}` });
  const [inv] = await db
    .insert(schema.invites)
    .values({ orgId, email, role: "rep", token, expiresAt: new Date(Date.now() + 86_400_000) })
    .returning();
  const settled = await atOnce(
    "update users set suspended_at = now(), suspended_reason = 'committed before invite' where id = $1",
    [id],
    [() => acceptInvite(id, token, "Renamed Invitee")],
  );
  assert.equal(settled[0].status, "fulfilled");
  assert.equal(settled[0].value, null);
  const memberships = await db.select().from(schema.members).where(eq(schema.members.userId, id));
  assert.equal(memberships.length, 0);
  const [invAfter] = await db.select().from(schema.invites).where(eq(schema.invites.id, inv.id));
  assert.equal(invAfter.acceptedAt, null);
});

test("publishReportAs waiting on FOR SHARE sees suspended_at immediately when suspend commits", { skip }, async () => {
  const { id, orgId, caller } = await seedTarget();
  const deckId = `deck-pub-${++n}`;
  const [deck] = await db
    .insert(schema.decks)
    .values({ id: deckId, orgId, ownerId: id, kind: "slides", title: "Race Publish", lang: "zh-CN", markdown: "# Slide 1\n\nBody" })
    .returning();
  const settled = await atOnce(
    "update users set suspended_at = now(), suspended_reason = 'committed before publish' where id = $1",
    [id],
    [() => publishReportAs(id, caller.org, deck)],
  );
  assert.equal(settled[0].status, "rejected");
  const pubs = await db.select().from(schema.publications).where(eq(schema.publications.deckId, deckId));
  assert.equal(pubs.length, 0);
});
