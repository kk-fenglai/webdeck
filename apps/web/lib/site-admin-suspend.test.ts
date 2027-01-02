import "./extract/test-reader";
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { db, withTransaction } from "./db";
import {
  accounts,
  apiTokens,
  balances,
  connections,
  connectionSecrets,
  deckMessages,
  deckVersions,
  decks,
  invites,
  knowledgeFiles,
  ledger,
  members,
  orgs,
  publications,
  siteAdminLogs,
  users,
} from "./db/schema";
import { hashEmailToken } from "./account";
import { SUSPENDED_MESSAGE, isUserActiveForShare, restoreUser, suspendUser } from "./account-status";
import { membershipForToken } from "./api-auth";
import { newToken } from "./api-tokens";
import { chargeTurn } from "./charging";
import { membershipForConnection } from "./connect/connections";
import { resource as connectResource } from "./connect/request";
import { keepUpload, startGeneration } from "./connector/generation";
import { needsNewPassword } from "./first-link";
import { balanceOf, topUp } from "./ledger";
import { bind as oauthBind, enter as oauthEnter } from "./oauth/accounts";
import { takeLock } from "./pages/lock";
import { watchTurnStop } from "./pages/turn-stop";
import { mailPasswordLink } from "./password-mail";
import { newReset } from "./password-reset";
import { hashUserPassword } from "./password";
import { createPageVersion } from "./publish";
import { SITE_ADMIN_COOKIE } from "./site-admin";
import { publishReportAs, PublishRefused } from "./slides/publishing";
import { getObject, putObject } from "./storage";
import { currentUserSession, type Membership } from "./tenant";
import { UNUSED, unusedSince } from "./unused-account";
import { acceptInvite, createWorkspace, leaveOrg } from "./workspace";

process.env.RESEND_API_KEY = "fake-resend-key";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
process.env.OPENAI_API_KEY = "fake-openai-key";

let auth: typeof import("./auth");
let loginActions: typeof import("../app/(auth)/login/actions");
let siteAdmin: typeof import("./site-admin");
let siteAdminData: typeof import("./site-admin-data");
let sendOtpRoute: typeof import("../app/api/site-admin/otp/send/route");
let verifyOtpRoute: typeof import("../app/api/site-admin/otp/verify/route");
let suspendRoute: typeof import("../app/api/site-admin/users/[id]/suspend/route");
let restoreRoute: typeof import("../app/api/site-admin/users/[id]/restore/route");
let logsRoute: typeof import("../app/api/site-admin/logs/route");
let confirmEmailRoute: typeof import("../app/api/account/confirm-email/route");

const ADMIN_ID = "su-admin-1";
const ADMIN2_ID = "su-admin-2";
const TARGET_ID = "su-target-1";
const PEER_ID = "su-peer-1";
const DELETABLE_ID = "su-deletable-1";

const ADMIN_EMAIL = "owner1@example.com";
const ADMIN2_EMAIL = "owner2@example.com";
const TARGET_EMAIL = "target@example.com";
const PEER_EMAIL = "peer@example.com";
const DELETABLE_EMAIL = "deletable@example.com";

const ORG_ID = "su-org-1";
const DECK_PAGE_ID = "su-deck-page";
const DECK_SLIDES_ID = "su-deck-slides";

function extractCodeFromMailBody(body: string): string {
  const match = body.match(/\b(\d{6})\b/);
  assert.ok(match, `expected 6-digit code in mail body: ${body}`);
  return match[1];
}

async function set2FACookieFor(adminId: string, adminEmail: string, session: string): Promise<string> {
  let code = "";
  const fetchMock = mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { html?: string; text?: string };
    code = extractCodeFromMailBody(body.text ?? body.html ?? "");
    return new Response(JSON.stringify({ id: "mail-ok" }), { status: 200 });
  });
  try {
    const { value: sendRes } = await actAs(
      adminId,
      () => sendOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/send", { method: "POST" })),
      { session },
    );
    assert.equal(sendRes?.status, 200, "OTP send should succeed");
  } finally {
    fetchMock.mock.restore();
  }
  const { value: verifyRes } = await actAs(
    adminId,
    () =>
      verifyOtpRoute.POST(
        new NextRequest("http://localhost:3000/api/site-admin/otp/verify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code }),
        }),
      ),
    { session },
  );
  assert.equal(verifyRes?.status, 200, `OTP verify failed for ${adminEmail}`);
  const setCookie = verifyRes?.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`${SITE_ADMIN_COOKIE}=([^;]+)`));
  assert.ok(match, `expected ${SITE_ADMIN_COOKIE} cookie`);
  return match[1];
}

function errorText(err: unknown): string {
  const cause = (err as { cause?: { message?: string } })?.cause;
  return `${String(err)} ${cause?.message ?? ""}`;
}

async function targetCaller(): Promise<Membership> {
  const [user] = await db.select().from(users).where(eq(users.id, TARGET_ID));
  const [org] = await db.select().from(orgs).where(eq(orgs.id, ORG_ID));
  const [member] = await db
    .select()
    .from(members)
    .where(and(eq(members.userId, TARGET_ID), eq(members.orgId, ORG_ID)));
  return { user: { id: user.id, email: user.email!, name: user.name }, org, member };
}

async function resetTargetActive() {
  await db
    .update(users)
    .set({ suspendedAt: null, suspendedReason: null, suspendedBy: null })
    .where(eq(users.id, TARGET_ID));
}

before(async () => {
  await migrated();
  [
    auth,
    loginActions,
    siteAdmin,
    siteAdminData,
    sendOtpRoute,
    verifyOtpRoute,
    suspendRoute,
    restoreRoute,
    logsRoute,
    confirmEmailRoute,
  ] = await Promise.all([
    import("./auth"),
    import("../app/(auth)/login/actions"),
    import("./site-admin"),
    import("./site-admin-data"),
    import("../app/api/site-admin/otp/send/route"),
    import("../app/api/site-admin/otp/verify/route"),
    import("../app/api/site-admin/users/[id]/suspend/route"),
    import("../app/api/site-admin/users/[id]/restore/route"),
    import("../app/api/site-admin/logs/route"),
    import("../app/api/account/confirm-email/route"),
  ]);

  const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60_000);
  await db.insert(users).values([
    {
      id: ADMIN_ID,
      email: ADMIN_EMAIL,
      name: "Owner One",
      emailVerified: oldDate,
      passwordHash: await hashUserPassword("admin-pass-1"),
      createdAt: oldDate,
    },
    {
      id: ADMIN2_ID,
      email: ADMIN2_EMAIL,
      name: "Owner Two",
      emailVerified: oldDate,
      passwordHash: await hashUserPassword("admin-pass-2"),
      createdAt: oldDate,
    },
    {
      id: TARGET_ID,
      email: TARGET_EMAIL,
      name: "Target User",
      emailVerified: oldDate,
      passwordHash: await hashUserPassword("target-pass-123"),
      createdAt: oldDate,
    },
    {
      id: PEER_ID,
      email: PEER_EMAIL,
      name: "Peer User",
      emailVerified: oldDate,
      passwordHash: await hashUserPassword("peer-pass-123"),
      createdAt: oldDate,
    },
    {
      id: DELETABLE_ID,
      email: DELETABLE_EMAIL,
      name: "Deletable User",
      emailVerified: oldDate,
      passwordHash: await hashUserPassword("del-pass-123"),
      createdAt: oldDate,
    },
  ]);

  await db.insert(orgs).values({ id: ORG_ID, name: "Shared Space", slug: "shared-space" });
  await db.insert(members).values([
    { orgId: ORG_ID, userId: TARGET_ID, role: "admin" },
    { orgId: ORG_ID, userId: PEER_ID, role: "rep" },
  ]);

  await db.insert(decks).values([
    { id: DECK_PAGE_ID, orgId: ORG_ID, ownerId: TARGET_ID, kind: "page", title: "Public Page", markdown: "" },
    { id: DECK_SLIDES_ID, orgId: ORG_ID, ownerId: TARGET_ID, kind: "slides", title: "Public Slides", markdown: "# Hi\n" },
  ]);
  await db.insert(deckVersions).values({
    id: "su-ver-1",
    deckId: DECK_PAGE_ID,
    version: 1,
    markdown: "",
    html: "<!doctype html><html><body>Published OK</body></html>",
    createdBy: TARGET_ID,
  });
  await db.insert(publications).values({
    id: "su-pub-1",
    deckId: DECK_PAGE_ID,
    orgId: ORG_ID,
    slug: "public-still-open",
    versionId: "su-ver-1",
    version: 1,
  });

  await topUp({ userId: TARGET_ID, micros: 5_000_000, paymentId: "stripe:pi_su_init", reason: "stripe" });
});

beforeEach(async () => {
  process.env.SITE_ADMIN_EMAILS = `${ADMIN_EMAIL},${ADMIN2_EMAIL}`;
  await resetTargetActive();
});

test("T1 & T5: suspend invalidates old session immediately, writes audit log; restore clears status with default or custom reason", async () => {
  // Active session before suspend
  const { value: beforeSess } = await actAs(TARGET_ID, () => currentUserSession());
  assert.ok(beforeSess && beforeSess.user.id === TARGET_ID);

  const [beforeUser] = await db.select().from(users).where(eq(users.id, TARGET_ID));
  const res = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Abuse detected");
  assert.equal(res.status, "ok");

  const [afterUser] = await db.select().from(users).where(eq(users.id, TARGET_ID));
  assert.ok(afterUser.suspendedAt instanceof Date);
  assert.equal(afterUser.suspendedReason, "Abuse detected");
  assert.equal(afterUser.suspendedBy, ADMIN_ID);
  assert.equal(afterUser.sessionVersion, (beforeUser.sessionVersion ?? 0) + 1);

  // Old session (even with matching sessionVersion) is rejected because suspendedAt is set
  const { value: duringSess } = await actAs(TARGET_ID, () => currentUserSession());
  assert.equal(duringSess, null);

  // Check log entry
  const [logRow] = await db.select().from(siteAdminLogs).where(eq(siteAdminLogs.id, res.logId));
  assert.equal(logRow.action, "suspend");
  assert.equal(logRow.actorUserId, ADMIN_ID);
  assert.equal(logRow.actorEmail, ADMIN_EMAIL);
  assert.equal(logRow.targetUserId, TARGET_ID);
  assert.equal(logRow.targetEmail, TARGET_EMAIL);
  assert.equal(logRow.reason, "Abuse detected");

  // Restore with empty reason -> defaults to "恢复账号"
  const restored = await restoreUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "   ");
  assert.equal(restored.status, "ok");
  const [restoredUser] = await db.select().from(users).where(eq(users.id, TARGET_ID));
  assert.equal(restoredUser.suspendedAt, null);
  assert.equal(restoredUser.suspendedReason, null);
  assert.equal(restoredUser.suspendedBy, null);

  const [restoreLog] = await db.select().from(siteAdminLogs).where(eq(siteAdminLogs.id, restored.logId));
  assert.equal(restoreLog.action, "restore");
  assert.equal(restoreLog.reason, "恢复账号");

  // After restore, OLD session (old sessionVersion) MUST stay invalid, while a NEW session works
  const { value: oldSessAfterRestore } = await actAs(TARGET_ID, () => currentUserSession());
  assert.equal(oldSessAfterRestore, null, "old session must stay invalid after restore");
  const freshJwt = await encode({
    token: { sub: TARGET_ID, sessionVersion: restoredUser.sessionVersion, loginId: "fresh-lid" },
    secret: process.env.AUTH_SECRET!,
    salt: "authjs.session-token",
  });
  const { value: afterSess } = await actAs(TARGET_ID, () => currentUserSession(), { session: freshJwt });
  assert.ok(afterSess && afterSess.user.id === TARGET_ID);
});

test("T2 & Correction #3: login blocked with generic message (never internal reason); unauthenticated entry points never reveal suspension", async () => {
  const internalReason = "INTERNAL_SECRET_FRAUD_REASON_XYZ";
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, internalReason);
  assert.equal(s.status, "ok");

  // 1. Password login with CORRECT password -> generic suspended message, NO internal reason
  const rightPass = await actAs("", () =>
    loginActions.passwordLogin(null, form({ email: TARGET_EMAIL, password: "target-pass-123" })),
  );
  assert.equal(rightPass.value?.error, SUSPENDED_MESSAGE);
  assert.ok(!String(rightPass.value?.error).includes(internalReason));

  // 2. Password login with WRONG password -> must NOT reveal suspension
  const wrongPass = await actAs("", () =>
    loginActions.passwordLogin(null, form({ email: TARGET_EMAIL, password: "totally-wrong-password" })),
  );
  assert.notEqual(wrongPass.value?.error, SUSPENDED_MESSAGE);
  assert.ok(!String(wrongPass.value?.error ?? "").includes("停用"));

  // 3. Registration with suspended email -> returns existing "already registered" message, NOT suspended
  const reg = await actAs("", () =>
    loginActions.register(
      null,
      form({ email: TARGET_EMAIL, password: "new-password-123", confirm: "new-password-123", name: "Anyone" }),
    ),
  );
  assert.notEqual(reg.value?.error, SUSPENDED_MESSAGE);
  assert.ok(String(reg.value?.error ?? "").includes("已经注册"), `unexpected register message: ${JSON.stringify(reg.value)}`);

  // 4. Send magic link -> behaves identically to normal/non-existent email (no early short-circuit)
  let mailSent = 0;
  const fetchMock = mock.method(globalThis, "fetch", async () => {
    mailSent++;
    return new Response(JSON.stringify({ id: "m" }), { status: 200 });
  });
  try {
    const linkRes = await actAs("", () => loginActions.sendLink(null, form({ email: TARGET_EMAIL })));
    assert.equal(`${linkRes.to?.pathname ?? ""}${linkRes.to?.search ?? ""}`, "/login?sent=1");
    assert.equal(mailSent, 1, "magic link request must take the exact same mail path as active accounts");
  } finally {
    fetchMock.mock.restore();
  }

  // 5. Password reset request -> returns null (no token created, no email)
  const resetRes = await newReset(TARGET_EMAIL);
  assert.equal(resetRes, null);

  // 6. First-link -> returns false
  const firstLinkRes = await needsNewPassword(TARGET_EMAIL);
  assert.equal(firstLinkRes, false);

  // 7. Confirm-email -> rejected for suspended user (email stays unchanged)
  const rawToken = "confirm-email-token-su";
  await db
    .update(users)
    .set({
      pendingEmail: "newtarget@example.com",
      pendingEmailHash: hashEmailToken(rawToken),
      pendingEmailExpires: new Date(Date.now() + 60_000),
    })
    .where(eq(users.id, TARGET_ID));
  const { value: confirmPost } = await actAs("", () =>
    confirmEmailRoute.POST(
      new NextRequest("http://localhost:3000/api/account/confirm-email", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `token=${rawToken}`,
      }),
    ),
  );
  assert.equal(confirmPost?.status, 404);
  const [stillOldEmail] = await db.select({ email: users.email }).from(users).where(eq(users.id, TARGET_ID));
  assert.equal(stillOldEmail.email, TARGET_EMAIL, "confirm-email must not change email of suspended user");
  await db
    .update(users)
    .set({ pendingEmail: null, pendingEmailHash: null, pendingEmailExpires: null })
    .where(eq(users.id, TARGET_ID));

  // 8. OAuth enter (verified email) -> returns "suspended"; OAuth bind -> returns "ended"
  const oauthRes = await oauthEnter("google", {
    id: "g-sub-target",
    email: TARGET_EMAIL,
    proven: true,
    name: "Target",
  });
  assert.equal(oauthRes, "suspended");

  const [targetNow] = await db.select().from(users).where(eq(users.id, TARGET_ID));
  const bindRes = await oauthBind(
    { user: TARGET_ID, version: targetNow.sessionVersion ?? 0 },
    "google",
    { id: "g-sub-bind", email: TARGET_EMAIL, proven: true, name: "Target" },
  );
  assert.equal(bindRes, "ended");
});

test("T3 & T4: API tokens and AI app (OAuth/MCP) connections are invalidated on suspend and stay invalid after restore", async () => {
  const { token: rawApiToken, hash: apiHash, prefix } = newToken();
  await db.insert(apiTokens).values({
    id: "su-tok-1",
    userId: TARGET_ID,
    orgId: ORG_ID,
    name: "CI Token",
    hash: apiHash,
    prefix,
  });

  const caller = await targetCaller();
  const [targetRow] = await db.select().from(users).where(eq(users.id, TARGET_ID));
  const [conn] = await db
    .insert(connections)
    .values({
      memberId: caller.member.id,
      sessionVersion: targetRow.sessionVersion ?? 0,
      clientId: "su-client-1",
      app: "Claude",
      resource: connectResource(),
    })
    .returning();
  const rawAccess = "at_su_access_token_1";
  const accessHash = createHash("sha256").update(rawAccess).digest("hex");
  await db.insert(connectionSecrets).values({
    hash: accessHash,
    connectionId: conn.id,
    kind: "access",
    expiresAt: new Date(Date.now() + 3600_000),
  });

  // Both work before suspend
  assert.ok(await membershipForToken(`Bearer ${rawApiToken}`));
  assert.ok(await membershipForConnection(`Bearer ${rawAccess}`));

  // Suspend
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Revoke credentials");
  assert.equal(s.status, "ok");

  assert.equal(await membershipForToken(`Bearer ${rawApiToken}`), null);
  assert.equal(await membershipForConnection(`Bearer ${rawAccess}`), null);

  // Restore -> old API token and old AI app connection MUST remain invalid
  const r = await restoreUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Back online");
  assert.equal(r.status, "ok");

  assert.equal(await membershipForToken(`Bearer ${rawApiToken}`), null, "old API token must stay revoked after restore");
  assert.equal(await membershipForConnection(`Bearer ${rawAccess}`), null, "old AI app token must stay invalid after restore");
});

test("T6 & T7: cannot suspend self or any site admin; validation and duplicate/concurrent 409 conflict", async () => {
  const selfRes = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, ADMIN_ID, "Self test");
  assert.equal(selfRes.status, "self_forbidden");

  const otherAdminRes = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, ADMIN2_ID, "Other admin test");
  assert.equal(otherAdminRes.status, "admin_forbidden");

  const emptyReason = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "   ");
  assert.equal(emptyReason.status, "invalid_reason");

  // Concurrent double suspend -> exactly one ok, one already_suspended
  const [a, b] = await Promise.all([
    suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Concurrent 1"),
    suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Concurrent 2"),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, ["already_suspended", "ok"]);

  // Second restore after first restore -> already_active
  const r1 = await restoreUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "");
  assert.equal(r1.status, "ok");
  const r2 = await restoreUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "");
  assert.equal(r2.status, "already_active");
});

test("T8: atomicity — if audit log insert fails, suspend rolls back completely (user, tokens, locks unchanged)", async () => {
  const lockTok = await takeLock(DECK_PAGE_ID, TARGET_ID, { renew: false });
  assert.ok(lockTok instanceof Date);
  const [beforeUser] = await db.select().from(users).where(eq(users.id, TARGET_ID));

  // Install a temporary BEFORE INSERT trigger that fails
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION fail_site_admin_log_insert() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'simulated audit log failure';
    END;
    $$ LANGUAGE plpgsql;
  `);
  await db.execute(sql`
    CREATE TRIGGER tmp_fail_log_insert
    BEFORE INSERT ON site_admin_logs
    FOR EACH ROW EXECUTE FUNCTION fail_site_admin_log_insert();
  `);

  try {
    await assert.rejects(
      () => suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Should roll back"),
      (err) => errorText(err).includes("simulated audit log failure"),
    );
  } finally {
    await db.execute(sql`DROP TRIGGER IF EXISTS tmp_fail_log_insert ON site_admin_logs`);
    await db.execute(sql`DROP FUNCTION IF EXISTS fail_site_admin_log_insert()`);
  }

  const [afterUser] = await db.select().from(users).where(eq(users.id, TARGET_ID));
  assert.equal(afterUser.suspendedAt, null, "suspendedAt must remain null after rollback");
  assert.equal(afterUser.sessionVersion, beforeUser.sessionVersion, "sessionVersion must not increment on rollback");
  const [deck] = await db.select().from(decks).where(eq(decks.id, DECK_PAGE_ID));
  assert.equal(deck.lockedBy, TARGET_ID, "deck lock must not be cleared on rollback");
  await db.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, DECK_PAGE_ID));
});

test("T9 & Correction #5: site_admin_logs blocks UPDATE, DELETE, and TRUNCATE at database level", async () => {
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Immutable check");
  assert.equal(s.status, "ok");

  await assert.rejects(
    () => db.execute(sql`UPDATE site_admin_logs SET reason = 'tampered' WHERE id = ${s.logId}`),
    (err) => errorText(err).includes("append-only"),
  );
  await assert.rejects(
    () => db.execute(sql`DELETE FROM site_admin_logs WHERE id = ${s.logId}`),
    (err) => errorText(err).includes("append-only"),
  );
  await assert.rejects(
    () => db.execute(sql`TRUNCATE site_admin_logs`),
    (err) => errorText(err).includes("append-only"),
  );
});

test("T10: deleting target user retains site_admin_logs with targetUserId and targetEmail", async () => {
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, DELETABLE_ID, "Before deletion");
  assert.equal(s.status, "ok");

  await db.delete(users).where(eq(users.id, DELETABLE_ID));
  const [logRow] = await db.select().from(siteAdminLogs).where(eq(siteAdminLogs.id, s.logId));
  assert.ok(logRow);
  assert.equal(logRow.targetUserId, DELETABLE_ID);
  assert.equal(logRow.targetEmail, DELETABLE_EMAIL);
});

test("T11 & Correction #4: published link, balance, content untouched; peer space member unaffected; Stripe top-up still settles", async () => {
  const balBefore = await balanceOf(TARGET_ID);
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Content check");
  assert.equal(s.status, "ok");

  // Published link still exists and is unchanged
  const [pub] = await db.select().from(publications).where(eq(publications.slug, "public-still-open"));
  assert.ok(pub && pub.revokedAt === null && pub.versionId === "su-ver-1");
  const [ver] = await db.select().from(deckVersions).where(eq(deckVersions.id, pub.versionId));
  assert.ok(ver && ver.html?.includes("Published OK"));

  // Peer member in the same space still has valid session
  const { value: peerSess } = await actAs(PEER_ID, () => currentUserSession());
  assert.ok(peerSess && peerSess.user.id === PEER_ID);

  // Balance unchanged on suspend
  assert.equal(await balanceOf(TARGET_ID), balBefore);

  // Stripe webhook top-up still credits suspended user's balance
  await topUp({
    userId: TARGET_ID,
    micros: 2_000_000,
    paymentId: "stripe:pi_su_while_suspended",
    reason: "stripe",
  });
  assert.equal(await balanceOf(TARGET_ID), balBefore + 2_000_000);
});

test("T12 & Corrections #1/#4: suspend aborts running Page, Slides, and Connector AI turns; aborted turn settles exact incurred cost once", async () => {
  // 1. Page turn
  const pageTok = await takeLock(DECK_PAGE_ID, TARGET_ID, { renew: false });
  assert.ok(pageTok instanceof Date);
  const pageStop = watchTurnStop({ deckId: DECK_PAGE_ID, userId: TARGET_ID, token: pageTok, pollMs: 60_000 });

  // 2. Slides turn
  const slidesTok = await takeLock(DECK_SLIDES_ID, TARGET_ID, { renew: false });
  assert.ok(slidesTok instanceof Date);
  const slidesStop = watchTurnStop({ deckId: DECK_SLIDES_ID, userId: TARGET_ID, token: slidesTok, pollMs: 60_000 });

  // 3. Connector turn (startGeneration creates a deck with lock + later schedules write with watchTurnStop)
  const caller = await targetCaller();
  let scheduled: (() => Promise<void>) | undefined;
  const started = await startGeneration(
    caller,
    { user_agreed: true, kind: "page", title: "Connector Page", instruction: "Build something" },
    (fn) => { scheduled = fn; },
  );
  assert.ok(started.id);
  assert.ok(scheduled);
  const [connDeckBefore] = await db.select().from(decks).where(eq(decks.id, started.id));
  assert.equal(connDeckBefore.lockedBy, TARGET_ID);
  assert.ok(connDeckBefore.lockedUntil instanceof Date);
  const connStop = watchTurnStop({
    deckId: started.id,
    userId: TARGET_ID,
    token: connDeckBefore.lockedUntil,
    pollMs: 60_000,
  });

  // Suspend user -> all 3 running turns must abort immediately and DB locks cleared
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Stop all AI");
  assert.equal(s.status, "ok");

  assert.equal(pageStop.signal.aborted, true, "page AI turn must abort immediately");
  assert.equal(slidesStop.signal.aborted, true, "slides AI turn must abort immediately");
  assert.equal(connStop.signal.aborted, true, "connector AI turn must abort immediately");
  pageStop.dispose();
  slidesStop.dispose();
  connStop.dispose();

  const [pDeck] = await db.select().from(decks).where(eq(decks.id, DECK_PAGE_ID));
  const [sDeck] = await db.select().from(decks).where(eq(decks.id, DECK_SLIDES_ID));
  const [cDeck] = await db.select().from(decks).where(eq(decks.id, started.id));
  assert.equal(pDeck.lockedBy, null);
  assert.equal(sDeck.lockedBy, null);
  assert.equal(cDeck.lockedBy, null);

  // Aborted turn cannot save a half-finished version (lock was cleared), AND incurred AI cost is settled once
  const balBefore = await balanceOf(TARGET_ID);
  await assert.rejects(() =>
    createPageVersion(
      pDeck,
      "<!doctype html><html><body>Half-baked</body></html>",
      TARGET_ID,
      "Prompt",
      null,
      { text: "Done", notices: [] },
      "en",
      async () => {},
      { userId: TARGET_ID, token: pageTok },
    ),
  );

  // Settle incurred cost of the aborted turn via chargeTurn (same path used when settling a turn)
  const prevBilling = process.env.BILLING_ENABLED;
  process.env.BILLING_ENABLED = "1";
  try {
    const [turnMsg] = await db
      .insert(deckMessages)
      .values({ deckId: DECK_PAGE_ID, userId: TARGET_ID, role: "user", content: "Aborted prompt" })
      .returning();
    const charged1 = await withTransaction((tx) =>
      chargeTurn(tx, {
        userId: TARGET_ID,
        turnId: turnMsg.id,
        kind: "page",
        cost: { text: 120_000, pictures: 0 },
        work: { files: 0, read: 0, wrote: 1 },
      }),
    );
    const charged2 = await withTransaction((tx) =>
      chargeTurn(tx, {
        userId: TARGET_ID,
        turnId: turnMsg.id,
        kind: "page",
        cost: { text: 120_000, pictures: 0 },
        work: { files: 0, read: 0, wrote: 1 },
      }),
    );
    assert.ok(charged1 && charged1.micros > 0, "incurred cost must be charged");
    assert.equal(charged2?.micros, charged1.micros, "idempotent replay returns the original receipt");
    assert.equal(await balanceOf(TARGET_ID), balBefore - charged1.micros, "duplicate settlement must not double-charge");
  } finally {
    if (prevBilling === undefined) delete process.env.BILLING_ENABLED;
    else process.env.BILLING_ENABLED = prevBilling;
  }
});

test("T13 & Correction #2: lock and upload race — post-auth suspend prevents takeLock, startGeneration, and keepUpload", async () => {
  const caller = await targetCaller();
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Race test");
  assert.equal(s.status, "ok");

  // takeLock refuses suspended user
  const tok = await takeLock(DECK_PAGE_ID, TARGET_ID, { renew: false });
  assert.equal(tok, null, "takeLock must refuse suspended user");

  // startGeneration refuses suspended user (even though caller was fetched before suspend!)
  await assert.rejects(() =>
    startGeneration(
      caller,
      { user_agreed: true, kind: "page", title: "Should fail", instruction: "No" },
      () => {},
    ),
  );

  // keepUpload refuses suspended user (even though caller was fetched before suspend!)
  await assert.rejects(
    () =>
      keepUpload(
        caller,
        {
          name: "notes.txt",
          mime: "text/plain",
          data: new TextEncoder().encode("hello world"),
        },
        { by: Date.now() + 60_000, queued: false },
      ),
    /suspended/i,
  );

  // isUserActiveForShare returns false inside tx
  const active = await withTransaction((tx) => isUserActiveForShare(tx, TARGET_ID));
  assert.equal(active, false);
});

test("T14: site-admin HTTP APIs enforce 404 for non-admin, 403 without 2FA, and 200 with 2FA", async () => {
  const makeSuspendReq = (reason: string) =>
    new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/suspend`, {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ reason }),
    });
  const makeRestoreReq = (reason?: string) =>
    new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/restore`, {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify(reason === undefined ? {} : { reason }),
    });
  const params = { params: Promise.resolve({ id: TARGET_ID }) };

  // Non-admin -> 404
  assert.equal((await actAs(PEER_ID, () => suspendRoute.POST(makeSuspendReq("x"), params))).value?.status, 404);
  assert.equal((await actAs(PEER_ID, () => restoreRoute.POST(makeRestoreReq(), params))).value?.status, 404);
  assert.equal(
    (await actAs(PEER_ID, () => logsRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/logs")))).value?.status,
    404,
  );

  // Site admin without 2FA -> 403
  assert.equal((await actAs(ADMIN_ID, () => suspendRoute.POST(makeSuspendReq("x"), params))).value?.status, 403);
  assert.equal((await actAs(ADMIN_ID, () => restoreRoute.POST(makeRestoreReq(), params))).value?.status, 403);
  assert.equal(
    (await actAs(ADMIN_ID, () => logsRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/logs")))).value?.status,
    403,
  );

  // Site admin with valid 2FA -> 200 (reuse same session JWT so loginId matches ap_sa_2fa binding)
  const adminSession = await encode({
    token: { sub: ADMIN_ID, sessionVersion: 0, loginId: "admin-login-t14" },
    secret: process.env.AUTH_SECRET!,
    salt: "authjs.session-token",
  });
  const cookie = await set2FACookieFor(ADMIN_ID, ADMIN_EMAIL, adminSession);
  const cookies = { [SITE_ADMIN_COOKIE]: cookie };

  const { value: sRes } = await actAs(ADMIN_ID, () => suspendRoute.POST(makeSuspendReq("API test suspend"), params), {
    cookies,
    session: adminSession,
  });
  assert.equal(sRes?.status, 200);

  const { value: lRes } = await actAs(
    ADMIN_ID,
    () => logsRoute.GET(new NextRequest(`http://localhost:3000/api/site-admin/logs?userId=${TARGET_ID}`)),
    { cookies, session: adminSession },
  );
  assert.equal(lRes?.status, 200);
  const lBody = (await lRes!.json()) as { logs: Array<{ action: string; reason: string }> };
  assert.ok(lBody.logs.some((l) => l.action === "suspend" && l.reason === "API test suspend"));

  const { value: rRes } = await actAs(ADMIN_ID, () => restoreRoute.POST(makeRestoreReq("API test restore"), params), {
    cookies,
    session: adminSession,
  });
  assert.equal(rRes?.status, 200);

  // Also check getSiteAdminUserDetail & searchSiteAdminUsers expose suspendedAt cleanly
  const detail = await siteAdminData.getSiteAdminUserDetail(TARGET_ID);
  assert.ok(detail);
  assert.equal(detail.user.suspendedAt, null);
  assert.ok(detail.logs.length >= 2);
});

test("T15: unused-account sweep does not delete suspended accounts", async () => {
  const staleId = "su-stale-1";
  const old = new Date(Date.now() - 10 * 24 * 60 * 60_000);
  await db.insert(users).values({
    id: staleId,
    email: "stale-suspended@example.com",
    emailVerified: null,
    passwordHash: null,
    createdAt: old,
  });
  await db.insert(accounts).values({
    userId: staleId,
    type: "oauth",
    provider: "google",
    providerAccountId: "g-stale-1",
    session_state: UNUSED,
  });

  // Before suspend, stale unverified account is eligible
  assert.equal(await unusedSince(db, staleId), "google");

  // Suspend it -> excluded from unusedSince
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, staleId, "Keep for audit");
  assert.equal(s.status, "ok");

  assert.equal(await unusedSince(db, staleId), null, "suspended user must not be swept by unusedSince");
});

test("T16 (R1 #1): suspend and restore APIs reject cross-site, missing Origin, and non-JSON Content-Type while preserving non-admin 404", async () => {
  const params = { params: Promise.resolve({ id: TARGET_ID }) };
  const adminSession = await encode({
    token: { sub: ADMIN_ID, sessionVersion: 0, loginId: "admin-login-t16" },
    secret: process.env.AUTH_SECRET!,
    salt: "authjs.session-token",
  });
  const cookie = await set2FACookieFor(ADMIN_ID, ADMIN_EMAIL, adminSession);
  const cookies = { [SITE_ADMIN_COOKIE]: cookie };

  // Non-admin with cross-site Origin MUST still get 404 first (not 403)
  const crossNonAdmin = new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/suspend`, {
    method: "POST",
    headers: { host: "localhost:3000", origin: "https://evil.example.com", "content-type": "text/plain" },
    body: JSON.stringify({ reason: "csrf" }),
  });
  assert.equal((await actAs(PEER_ID, () => suspendRoute.POST(crossNonAdmin, params))).value?.status, 404);

  const logsBefore = (await db.select().from(siteAdminLogs).where(eq(siteAdminLogs.targetUserId, TARGET_ID))).length;

  const badRequests = [
    // Cross-site Origin with text/plain
    new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/suspend`, {
      method: "POST",
      headers: { host: "localhost:3000", origin: "https://evil.example.com", "content-type": "text/plain" },
      body: JSON.stringify({ reason: "cross-site text/plain" }),
    }),
    // Cross-site Origin with application/json
    new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/suspend`, {
      method: "POST",
      headers: { host: "localhost:3000", origin: "https://evil.example.com", "content-type": "application/json" },
      body: JSON.stringify({ reason: "cross-site json" }),
    }),
    // Missing Origin
    new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/suspend`, {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ reason: "missing origin" }),
    }),
    // Same-origin but wrong Content-Type
    new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/suspend`, {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "text/plain" },
      body: JSON.stringify({ reason: "wrong content-type" }),
    }),
  ];

  for (const req of badRequests) {
    const { value: res } = await actAs(ADMIN_ID, () => suspendRoute.POST(req, params), { cookies, session: adminSession });
    assert.equal(res?.status, 403, `expected 403 for bad suspend request, got ${res?.status}`);
  }
  const [stillActive] = await db.select({ suspendedAt: users.suspendedAt }).from(users).where(eq(users.id, TARGET_ID));
  assert.equal(stillActive.suspendedAt, null, "rejected CSRF requests must not suspend target");
  assert.equal(
    (await db.select().from(siteAdminLogs).where(eq(siteAdminLogs.targetUserId, TARGET_ID))).length,
    logsBefore,
    "rejected CSRF requests must not write audit logs",
  );

  // Same-origin + application/json; charset=utf-8 succeeds
  const goodSuspend = new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/suspend`, {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ reason: "Same-origin valid suspend" }),
  });
  const { value: okSuspend } = await actAs(ADMIN_ID, () => suspendRoute.POST(goodSuspend, params), { cookies, session: adminSession });
  assert.equal(okSuspend?.status, 200);

  // Restore rejects cross-site, missing Origin, wrong Content-Type
  const badRestores = [
    new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/restore`, {
      method: "POST",
      headers: { host: "localhost:3000", origin: "https://evil.example.com", "content-type": "application/json" },
      body: JSON.stringify({ reason: "cross-site restore" }),
    }),
    new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/restore`, {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ reason: "missing origin restore" }),
    }),
    new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/restore`, {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "text/plain" },
      body: JSON.stringify({ reason: "wrong ct restore" }),
    }),
  ];
  for (const req of badRestores) {
    const { value: res } = await actAs(ADMIN_ID, () => restoreRoute.POST(req, params), { cookies, session: adminSession });
    assert.equal(res?.status, 403, `expected 403 for bad restore request, got ${res?.status}`);
  }
  const [stillSuspended] = await db.select({ suspendedAt: users.suspendedAt }).from(users).where(eq(users.id, TARGET_ID));
  assert.notEqual(stillSuspended.suspendedAt, null, "rejected CSRF restore must not restore target");

  // Same-origin restore succeeds
  const goodRestore = new NextRequest(`http://localhost:3000/api/site-admin/users/${TARGET_ID}/restore`, {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  const { value: okRestore } = await actAs(ADMIN_ID, () => restoreRoute.POST(goodRestore, params), { cookies, session: adminSession });
  assert.equal(okRestore?.status, 200);
});

test("T17 (R1 #2): suspended user cannot createWorkspace, acceptInvite, or publishReportAs; admin can still leaveOrg a suspended member", async () => {
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Block workspace & publish writes");
  assert.equal(s.status, "ok");

  // 1. createWorkspace returns false and writes nothing (no org, no member, user.name unchanged)
  const [beforeUser] = await db.select({ name: users.name }).from(users).where(eq(users.id, TARGET_ID));
  const orgsBefore = (await db.select({ id: orgs.id }).from(orgs)).length;
  const created = await createWorkspace(TARGET_ID, "Renamed Suspended", { kind: "company", name: "Should Not Exist", publicName: "Should Not Exist" });
  assert.equal(created, false, "suspended user must not createWorkspace");
  assert.equal((await db.select({ id: orgs.id }).from(orgs)).length, orgsBefore);
  const [afterUser] = await db.select({ name: users.name }).from(users).where(eq(users.id, TARGET_ID));
  assert.equal(afterUser.name, beforeUser.name);

  // 2. acceptInvite returns null and leaves invite unaccepted & no membership written
  const invOrgId = "su-inv-org-t17";
  await db.insert(orgs).values({ id: invOrgId, name: "Invite Org T17", slug: "invite-org-t17" }).onConflictDoNothing();
  const invToken = "tok-r1-t17-" + Date.now();
  const [inv] = await db
    .insert(invites)
    .values({
      orgId: invOrgId,
      email: TARGET_EMAIL,
      role: "rep",
      token: invToken,
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    .returning();
  const accepted = await acceptInvite(TARGET_ID, invToken, "Renamed By Invite");
  assert.equal(accepted, null, "suspended user must not acceptInvite");
  const [invAfter] = await db.select().from(invites).where(eq(invites.id, inv.id));
  assert.equal(invAfter.acceptedAt, null);
  const joined = await db.select().from(members).where(and(eq(members.orgId, invOrgId), eq(members.userId, TARGET_ID)));
  assert.equal(joined.length, 0);

  // 3. publishReportAs refuses suspended user (cannot newly publish content)
  const unpubDeckId = "su-unpub-deck-t17";
  await db.delete(publications).where(eq(publications.deckId, unpubDeckId));
  await db.delete(decks).where(eq(decks.id, unpubDeckId));
  const [unpubDeck] = await db
    .insert(decks)
    .values({
      id: unpubDeckId,
      orgId: ORG_ID,
      ownerId: TARGET_ID,
      kind: "slides",
      title: "Unpublished T17",
      lang: "zh-CN",
      markdown: "# Hello\n\nBody",
    })
    .returning();
  const [org] = await db.select().from(orgs).where(eq(orgs.id, ORG_ID));
  await assert.rejects(() => publishReportAs(TARGET_ID, org, unpubDeck), PublishRefused);
  const pubs = await db.select().from(publications).where(eq(publications.deckId, unpubDeckId));
  assert.equal(pubs.length, 0, "suspended user must not create a new publication");

  // 4. Admin can still remove a suspended member via leaveOrg
  const extraOrgId = "su-leave-org-t17";
  await db.insert(orgs).values({ id: extraOrgId, name: "Leave Org T17", slug: "leave-org-t17" }).onConflictDoNothing();
  await db.insert(members).values({ orgId: extraOrgId, userId: PEER_ID, role: "admin" }).onConflictDoNothing();
  const [susMember] = await db
    .insert(members)
    .values({ orgId: extraOrgId, userId: TARGET_ID, role: "rep" })
    .returning();
  await leaveOrg(extraOrgId, susMember.id);
  const remaining = await db.select().from(members).where(eq(members.id, susMember.id));
  assert.equal(remaining.length, 0, "admin must still be able to remove a suspended member");
});

test("T18 (R1 #4): email magic-link request does not reveal suspension across sendLink and POST /api/auth/signin/resend; clicking link blocks suspended user; password reset is uniform", async () => {
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Hide suspension on email request");
  assert.equal(s.status, "ok");

  const activeEmail = PEER_EMAIL;
  const missingEmail = "nonexistent-t18@example.com";
  const suspendedEmail = TARGET_EMAIL;

  // Helper: POST /api/auth/signin/resend via real Auth.js handlers
  async function postResend(email: string) {
    const csrfRes = await auth.handlers.GET(new NextRequest("http://localhost:3000/api/auth/csrf"));
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const cookieHeader = (csrfRes.headers.getSetCookie?.() ?? [csrfRes.headers.get("set-cookie") ?? ""])
      .map((c) => c.split(";")[0])
      .filter(Boolean)
      .join("; ");
    const res = await auth.handlers.POST(
      new NextRequest("http://localhost:3000/api/auth/signin/resend", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          cookie: cookieHeader,
        },
        body: new URLSearchParams({ csrfToken, email, callbackUrl: "/pages" }).toString(),
      }),
    );
    return { status: res.status, location: res.headers.get("location") };
  }

  // Case A: mail succeeds -> normal, missing, suspended all have identical status & redirect for both POST and sendLink,
  // AND capture the suspended account's magic link to verify clicking it is blocked!
  let suspendedMagicLink = "";
  const okFetch = mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? "{}")) as { to?: string | string[]; html?: string; text?: string };
    const to = Array.isArray(payload.to) ? payload.to[0] : payload.to;
    if (to === suspendedEmail) {
      const m = `${payload.text ?? ""} ${payload.html ?? ""}`.match(/https?:\/\/[^\s"'<>]+api\/auth\/callback\/resend[^\s"'<>]+/);
      if (m) suspendedMagicLink = m[0].replace(/&amp;/g, "&");
    }
    return new Response(JSON.stringify({ id: "mail-ok" }), { status: 200 });
  });
  try {
    const [pActive, pMissing, pSusp] = await Promise.all([
      postResend(activeEmail),
      postResend(missingEmail),
      postResend(suspendedEmail),
    ]);
    assert.deepEqual(pSusp, pActive, "POST /api/auth/signin/resend must match active account on mail success");
    assert.deepEqual(pSusp, pMissing, "POST /api/auth/signin/resend must match missing account on mail success");

    const sActive = await actAs("", () => loginActions.sendLink(null, form({ email: activeEmail })));
    const sMissing = await actAs("", () => loginActions.sendLink(null, form({ email: missingEmail })));
    const sSusp = await actAs("", () => loginActions.sendLink(null, form({ email: suspendedEmail })));
    assert.equal(`${sSusp.to?.pathname}${sSusp.to?.search}`, `${sActive.to?.pathname}${sActive.to?.search}`);
    assert.equal(`${sSusp.to?.pathname}${sSusp.to?.search}`, `${sMissing.to?.pathname}${sMissing.to?.search}`);
    assert.equal(sSusp.value?.error, sActive.value?.error);
  } finally {
    okFetch.mock.restore();
  }

  // Clicking the magic link for the suspended account MUST be blocked with /login?error=suspended and NO session cookie
  assert.ok(suspendedMagicLink, "expected suspended account to receive a magic link on request");
  const cbRes = await auth.handlers.GET(new NextRequest(suspendedMagicLink));
  assert.equal(cbRes.status, 302);
  const cbLoc = cbRes.headers.get("location") ?? "";
  assert.ok(cbLoc.includes("/login?error=suspended"), `expected redirect to /login?error=suspended, got ${cbLoc}`);
  const cbCookies = (cbRes.headers.getSetCookie?.() ?? [cbRes.headers.get("set-cookie") ?? ""]).join("\n");
  assert.ok(!cbCookies.includes("authjs.session-token="), "clicking suspended magic link must NOT issue a session cookie");

  // Case B: mail provider fails (HTTP 500) -> all three emails yield identical status/redirect/error
  const failFetch = mock.method(globalThis, "fetch", async () => new Response("provider down", { status: 500 }));
  try {
    const [pActive, pMissing, pSusp] = await Promise.all([
      postResend(activeEmail),
      postResend(missingEmail),
      postResend(suspendedEmail),
    ]);
    assert.deepEqual(pSusp, pActive, "POST /api/auth/signin/resend must match active account on mail failure");
    assert.deepEqual(pSusp, pMissing, "POST /api/auth/signin/resend must match missing account on mail failure");

    const sActive = await actAs("", () => loginActions.sendLink(null, form({ email: activeEmail })));
    const sMissing = await actAs("", () => loginActions.sendLink(null, form({ email: missingEmail })));
    const sSusp = await actAs("", () => loginActions.sendLink(null, form({ email: suspendedEmail })));
    assert.equal(sSusp.value?.error, sActive.value?.error);
    assert.equal(sSusp.value?.error, sMissing.value?.error);
    assert.equal(sSusp.to?.pathname, sActive.to?.pathname);
  } finally {
    failFetch.mock.restore();
  }

  // Case C: mail unconfigured (RESEND_API_KEY unset) -> all three emails yield identical status/redirect/error
  const prevKey = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    const [pActive, pMissing, pSusp] = await Promise.all([
      postResend(activeEmail),
      postResend(missingEmail),
      postResend(suspendedEmail),
    ]);
    assert.deepEqual(pSusp, pActive, "POST /api/auth/signin/resend must match active account when unconfigured");
    assert.deepEqual(pSusp, pMissing, "POST /api/auth/signin/resend must match missing account when unconfigured");

    const sActive = await actAs("", () => loginActions.sendLink(null, form({ email: activeEmail })));
    const sMissing = await actAs("", () => loginActions.sendLink(null, form({ email: missingEmail })));
    const sSusp = await actAs("", () => loginActions.sendLink(null, form({ email: suspendedEmail })));
    assert.equal(sSusp.value?.error, sActive.value?.error);
    assert.equal(sSusp.value?.error, sMissing.value?.error);
    assert.equal(sSusp.to?.pathname, sActive.to?.pathname);

    // Password reset (mailPasswordLink) is also uniform across active, missing, and suspended
    const rActive = (await actAs("", () => mailPasswordLink(activeEmail, "forgot"))).value;
    const rMissing = (await actAs("", () => mailPasswordLink(missingEmail, "forgot"))).value;
    const rSusp = (await actAs("", () => mailPasswordLink(suspendedEmail, "forgot"))).value;
    assert.deepEqual(rSusp, rActive);
    assert.deepEqual(rSusp, rMissing);
  } finally {
    process.env.RESEND_API_KEY = prevKey;
  }
});

test("T19 (R1 #6): upload rejected due to suspension cleans up the newly stored object without touching other objects", async () => {
  const { blobs } = await import("./db/schema");
  const caller = await targetCaller();
  const s = await suspendUser({ id: ADMIN_ID, email: ADMIN_EMAIL }, TARGET_ID, "Cleanup orphan upload");
  assert.equal(s.status, "ok");

  // Put an unrelated pre-existing object to ensure it is never touched
  const otherKey = `${ORG_ID}/unrelated-keep-me.txt`;
  await putObject(otherKey, new TextEncoder().encode("keep"), "text/plain");
  const keysBefore = new Set((await db.select({ key: blobs.key }).from(blobs)).map((b) => b.key));

  // keepUpload without f.key stores a fresh object and must delete it when suspended
  await assert.rejects(
    () =>
      keepUpload(
        caller,
        {
          name: "orphan-check.txt",
          mime: "text/plain",
          data: new TextEncoder().encode("temporary bytes"),
        },
        { by: Date.now() + 60_000, queued: false },
      ),
    /suspended/i,
  );

  // No new orphan object may remain in blobs
  const keysAfter = new Set((await db.select({ key: blobs.key }).from(blobs)).map((b) => b.key));
  assert.deepEqual([...keysAfter].sort(), [...keysBefore].sort(), "rejected upload must not leave any orphan object");

  // Unrelated object must remain intact
  const stillThere = await getObject(otherKey);
  assert.ok(stillThere, "unrelated object must not be deleted");
});
