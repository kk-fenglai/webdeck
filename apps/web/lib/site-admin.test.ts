import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db, withTransaction } from "./db";
import { apiTokens, balances, deckMessages, decks, generations, ledger, members, orgs, rateLimits, users, verificationTokens } from "./db/schema";
import { balanceOf, charge, refund, setTakenBack, topUp } from "./ledger";
import { hashUserPassword } from "./password";

process.env.RESEND_API_KEY = "fake-resend-key";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";

let auth: typeof import("./auth");
let loginActions: typeof import("../app/(auth)/login/actions");
let siteAdmin: typeof import("./site-admin");
let siteAdminData: typeof import("./site-admin-data");
let sendOtpRoute: typeof import("../app/api/site-admin/otp/send/route");
let verifyOtpRoute: typeof import("../app/api/site-admin/otp/verify/route");
let overviewRoute: typeof import("../app/api/site-admin/overview/route");
let usersRoute: typeof import("../app/api/site-admin/users/route");
let userDetailRoute: typeof import("../app/api/site-admin/users/[id]/route");
let billingRoute: typeof import("../app/api/site-admin/billing/route");
let aiCostRoute: typeof import("../app/api/site-admin/ai-cost/route");
let logoutRoute: typeof import("../app/api/site-admin/logout/route");
let siteAdminPage: typeof import("../app/site-admin/page");

const ADMIN_ID = "u-site-admin";
const UNVERIFIED_ADMIN_ID = "u-site-admin-unverified";
const NORMAL_ID = "u-normal";
const SPACE_ADMIN_ID = "u-space-admin";
const ADMIN_EMAIL = "owner-test@example.com";
const UNVERIFIED_ADMIN_EMAIL = "unverified-owner@example.com";
const NORMAL_EMAIL = "normal-user@example.com";
const SPACE_ADMIN_EMAIL = "space-admin@example.com";

function isNotFoundError(err: unknown): boolean {
  const digest = String((err as { digest?: string })?.digest ?? "");
  return digest.includes("NEXT_HTTP_ERROR_FALLBACK;404") || digest === "NEXT_NOT_FOUND";
}

function extractCodeFromMailBody(body: string): string {
  const match = body.match(/\b(\d{6})\b/);
  assert.ok(match, `expected 6-digit code in mail body: ${body}`);
  return match[1];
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
    overviewRoute,
    usersRoute,
    userDetailRoute,
    billingRoute,
    aiCostRoute,
    logoutRoute,
    siteAdminPage,
  ] = await Promise.all([
    import("./auth"),
    import("../app/(auth)/login/actions"),
    import("./site-admin"),
    import("./site-admin-data"),
    import("../app/api/site-admin/otp/send/route"),
    import("../app/api/site-admin/otp/verify/route"),
    import("../app/api/site-admin/overview/route"),
    import("../app/api/site-admin/users/route"),
    import("../app/api/site-admin/users/[id]/route"),
    import("../app/api/site-admin/billing/route"),
    import("../app/api/site-admin/ai-cost/route"),
    import("../app/api/site-admin/logout/route"),
    import("../app/site-admin/page"),
  ]);

  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60_000);

  await db.insert(users).values([
    { id: ADMIN_ID, email: ADMIN_EMAIL, name: "Site Owner", plan: "paid", emailVerified: daysAgo(45), passwordHash: await hashUserPassword("secret-pass-1"), createdAt: daysAgo(45) },
    { id: UNVERIFIED_ADMIN_ID, email: UNVERIFIED_ADMIN_EMAIL, name: "Unverified Owner", plan: "free", emailVerified: null, passwordHash: await hashUserPassword("secret-pass-4"), createdAt: daysAgo(1) },
    { id: NORMAL_ID, email: NORMAL_EMAIL, name: "Alice Buyer", plan: "free", emailVerified: daysAgo(3), passwordHash: await hashUserPassword("secret-pass-2"), createdAt: daysAgo(3) },
    { id: SPACE_ADMIN_ID, email: SPACE_ADMIN_EMAIL, name: "Bob SpaceAdmin", plan: "paid", emailVerified: daysAgo(15), passwordHash: await hashUserPassword("secret-pass-3"), createdAt: daysAgo(15) },
  ]);

  await db.insert(orgs).values({ id: "org-1", name: "Acme Space", slug: "acme-space" });
  await db.insert(members).values([
    { orgId: "org-1", userId: SPACE_ADMIN_ID, role: "admin" },
    { orgId: "org-1", userId: NORMAL_ID, role: "rep" },
  ]);

  await db.insert(decks).values([
    { id: "deck-1", orgId: "org-1", ownerId: NORMAL_ID, title: "CONFIDENTIAL_DECK_TITLE_1", markdown: "SECRET_DECK_MARKDOWN_CONTENT" },
    { id: "deck-2", orgId: "org-1", ownerId: NORMAL_ID, title: "CONFIDENTIAL_DECK_TITLE_2", markdown: "ANOTHER_SECRET_CONTENT" },
  ]);

  await db.insert(deckMessages).values({
    id: "msg-1",
    deckId: "deck-1",
    userId: NORMAL_ID,
    role: "user",
    content: "PRIVATE_CHAT_PROMPT_CONTENT",
  });

  await db.insert(apiTokens).values({
    id: "tok-1",
    userId: NORMAL_ID,
    orgId: "org-1",
    name: "Secret Token",
    hash: "super-secret-api-token-hash",
    prefix: "ap_secret",
  });

  await topUp({ userId: NORMAL_ID, micros: 10_000_000, paymentId: "stripe:pi_1", reason: "stripe" });
  await charge({ userId: NORMAL_ID, micros: 2_500_000, turnId: "msg-1", reason: "page" });
  await refund({ turnId: "msg-1", reason: "error" });
  await charge({ userId: NORMAL_ID, micros: 1_200_000, turnId: "turn-2", reason: "slides" });
  await topUp({ userId: SPACE_ADMIN_ID, micros: 5_000_000, paymentId: "stripe:pi_2", reason: "stripe" });
  await charge({ userId: SPACE_ADMIN_ID, micros: 800_000, turnId: "turn-3", reason: "page" });

  await db.insert(generations).values([
    { orgId: "org-1", deckId: "deck-1", userId: NORMAL_ID, kind: "page", model: "m1", costMicros: 400_000, status: "ok", createdAt: daysAgo(1) },
    { orgId: "org-1", deckId: "deck-1", userId: NORMAL_ID, kind: "page", model: "m1", costMicros: null, status: "ok", createdAt: daysAgo(1) },
    { orgId: "org-1", deckId: "deck-1", userId: NORMAL_ID, kind: "generate", model: "m1", costMicros: 300_000, status: "ok", createdAt: daysAgo(2) },
    { orgId: "org-1", deckId: null, userId: SPACE_ADMIN_ID, kind: "page", model: "m1", costMicros: null, status: "ok", createdAt: daysAgo(1) },
    { orgId: "org-1", deckId: null, userId: SPACE_ADMIN_ID, kind: "page", model: "m1", costMicros: 250_000, status: "ok", createdAt: daysAgo(1) },
  ]);
});

beforeEach(async () => {
  process.env.SITE_ADMIN_EMAILS = `  ${ADMIN_EMAIL.toUpperCase()} , ${UNVERIFIED_ADMIN_EMAIL} , other-admin@example.com `;
  await db.delete(verificationTokens);
  await db.delete(rateLimits);
});

test("SITE_ADMIN_EMAILS unset or empty denies everyone with 404", async () => {
  for (const val of [undefined, "", "   ,  "]) {
    if (val === undefined) delete process.env.SITE_ADMIN_EMAILS;
    else process.env.SITE_ADMIN_EMAILS = val;

    await assert.rejects(
      () => actAs(ADMIN_ID, () => siteAdminPage.default({ searchParams: Promise.resolve({}) })),
      isNotFoundError,
    );

    const { value: res } = await actAs(ADMIN_ID, () => overviewRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/overview")));
    assert.equal(res?.status, 404);
  }
});

test("unauthenticated, normal user, and space admin get 404 on page and all site-admin APIs", async () => {
  const endpoints: Array<() => Promise<Response>> = [
    () => sendOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/send", { method: "POST" })),
    () => verifyOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/verify", { method: "POST", body: JSON.stringify({ code: "123456" }) })),
    () => overviewRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/overview")),
    () => usersRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/users")),
    () => userDetailRoute.GET(new NextRequest(`http://localhost:3000/api/site-admin/users/${NORMAL_ID}`), { params: Promise.resolve({ id: NORMAL_ID }) }),
    () => billingRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/billing")),
    () => aiCostRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/ai-cost")),
    () => logoutRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/logout", { method: "POST" })),
  ];

  const cases: Array<{ label: string; userId: string; session?: string }> = [
    { label: "unauthenticated", userId: NORMAL_ID, session: "" },
    { label: "normal user", userId: NORMAL_ID },
    { label: "space admin", userId: SPACE_ADMIN_ID },
  ];

  for (const c of cases) {
    await assert.rejects(
      () => actAs(c.userId, () => siteAdminPage.default({ searchParams: Promise.resolve({}) }), { session: c.session }),
      isNotFoundError,
      `page should 404 for ${c.label}`,
    );

    for (const call of endpoints) {
      const { value: res } = await actAs(c.userId, call, { session: c.session });
      assert.equal(res?.status, 404, `API should 404 for ${c.label}`);
    }
  }
});

test("site admin without 2FA cookie cannot access any data API", async () => {
  const dataCalls: Array<() => Promise<Response>> = [
    () => overviewRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/overview")),
    () => usersRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/users")),
    () => userDetailRoute.GET(new NextRequest(`http://localhost:3000/api/site-admin/users/${NORMAL_ID}`), { params: Promise.resolve({ id: NORMAL_ID }) }),
    () => billingRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/billing")),
    () => aiCostRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/ai-cost")),
  ];

  for (const call of dataCalls) {
    const { value: res } = await actAs(ADMIN_ID, call);
    assert.equal(res?.status, 403);
  }
});

test("OTP stores only sha256 hash, expires after 10 minutes, invalidates after 5 wrong attempts, and enforces send rate limit", async () => {
  const sentBodies: string[] = [];
  const fetchMock = mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
    sentBodies.push(payload.text ?? "");
    return Response.json({ id: "mail-1" });
  });

  try {
    // 1. Send OTP and verify only sha256 hash is stored in DB
    const { value: sendRes } = await actAs(ADMIN_ID, () =>
      sendOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/send", { method: "POST" })),
    );
    assert.equal(sendRes?.status, 200);
    assert.equal(sentBodies.length, 1);
    const code1 = extractCodeFromMailBody(sentBodies[0]);
    const expectedHash = createHash("sha256").update(code1).digest("hex");

    const rows = await db.select().from(verificationTokens).where(eq(verificationTokens.identifier, `site-admin-otp:${ADMIN_ID}`));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].token, expectedHash);
    assert.notEqual(rows[0].token, code1);

    // 2. Expiry: 10 minutes + 1s later must fail
    const expiredResult = await siteAdmin.verifySiteAdminOtp(
      { id: ADMIN_ID, email: ADMIN_EMAIL, sessionVersion: 0, loginId: "login-1" },
      code1,
      new Date(Date.now() + 10 * 60_000 + 1000),
    );
    assert.equal(expiredResult.ok, false);
    assert.equal(expiredResult.reason, "expired");

    // 3. Send a fresh OTP and test 5 wrong attempts invalidation
    const { value: sendRes2 } = await actAs(ADMIN_ID, () =>
      sendOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/send", { method: "POST" })),
    );
    assert.equal(sendRes2?.status, 200);
    const code2 = extractCodeFromMailBody(sentBodies[1]);
    const wrongCode = code2 === "000000" ? "111111" : "000000";

    for (let i = 1; i <= 4; i++) {
      const r = await siteAdmin.verifySiteAdminOtp({ id: ADMIN_ID, email: ADMIN_EMAIL, sessionVersion: 0, loginId: "login-1" }, wrongCode);
      assert.equal(r.ok, false);
      assert.equal(r.reason, "wrong");
      assert.equal(r.remaining, 5 - i);
    }
    // 5th wrong attempt invalidates the token immediately
    const fifth = await siteAdmin.verifySiteAdminOtp({ id: ADMIN_ID, email: ADMIN_EMAIL, sessionVersion: 0, loginId: "login-1" }, wrongCode);
    assert.equal(fifth.ok, false);
    assert.equal(fifth.reason, "invalidated");

    // Even the right code no longer works now
    const afterInvalid = await siteAdmin.verifySiteAdminOtp({ id: ADMIN_ID, email: ADMIN_EMAIL, sessionVersion: 0, loginId: "login-1" }, code2);
    assert.equal(afterInvalid.ok, false);
    assert.equal(afterInvalid.reason, "expired");

    // 4. Rate limit on sending OTP (already sent 2 in this window; max 5 per window)
    for (let i = 0; i < 3; i++) {
      const { value: r } = await actAs(ADMIN_ID, () =>
        sendOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/send", { method: "POST" })),
      );
      assert.equal(r?.status, 200);
    }
    const { value: limited } = await actAs(ADMIN_ID, () =>
      sendOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/send", { method: "POST" })),
    );
    assert.equal(limited?.status, 429);
  } finally {
    fetchMock.mock.restore();
  }
});

test("OTP mail failure returns error and never stores token or grants access", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async () =>
    Response.json({ statusCode: 403, name: "validation_error", message: "forbidden" }, { status: 403 }),
  );

  try {
    const { value: sendRes } = await actAs(ADMIN_ID, () =>
      sendOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/send", { method: "POST" })),
    );
    assert.equal(sendRes?.status, 502);
    const rows = await db.select().from(verificationTokens).where(eq(verificationTokens.identifier, `site-admin-otp:${ADMIN_ID}`));
    assert.equal(rows.length, 0);
  } finally {
    fetchMock.mock.restore();
  }
});

test("verified site admin gets accurate overview, users, user detail, billing, and AI cost without leaking secrets or project content", async () => {
  const { value: current, session } = await actAs(ADMIN_ID, () => siteAdmin.currentSiteAdminUser());
  assert.ok(current);
  const cookie = siteAdmin.signSiteAdminCookie(ADMIN_ID, 0, current.loginId);
  const cookies = { [siteAdmin.SITE_ADMIN_COOKIE]: cookie };

  // Overview
  const { value: ovRes } = await actAs(ADMIN_ID, () => overviewRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/overview")), { session, cookies });
  assert.equal(ovRes?.status, 200);
  const ov = await ovRes!.json();
  assert.equal(ov.totalUsers, 4);
  assert.equal(ov.newUsers7d, 2);
  assert.equal(ov.newUsers30d, 3);
  assert.equal(ov.totalTopupMicros, 15_000_000);
  assert.equal(ov.totalChargeMicros, 2_000_000);

  // Users search
  const { value: usersRes } = await actAs(ADMIN_ID, () => usersRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/users?q=alice")), { session, cookies });
  assert.equal(usersRes?.status, 200);
  const usersJson = await usersRes!.json();
  assert.equal(usersJson.users.length, 1);
  assert.equal(usersJson.users[0].id, NORMAL_ID);
  assert.equal(usersJson.users[0].deckCount, 2);
  assert.equal(usersJson.users[0].balanceMicros, 8_800_000);

  // User detail
  const { value: detailRes } = await actAs(
    ADMIN_ID,
    () => userDetailRoute.GET(new NextRequest(`http://localhost:3000/api/site-admin/users/${NORMAL_ID}`), { params: Promise.resolve({ id: NORMAL_ID }) }),
    { session, cookies },
  );
  assert.equal(detailRes?.status, 200);
  const detailText = await detailRes!.text();
  const detail = JSON.parse(detailText);
  assert.equal(detail.user.id, NORMAL_ID);
  assert.equal(detail.user.plan, "free");
  assert.equal(detail.user.balanceMicros, 8_800_000);
  assert.equal(detail.user.deckCount, 2);
  assert.equal(detail.recentCharges.length, 2);

  // Must NEVER leak project content/titles, password hashes, API tokens, or OTPs
  for (const forbidden of [
    "CONFIDENTIAL_DECK_TITLE_1",
    "SECRET_DECK_MARKDOWN_CONTENT",
    "PRIVATE_CHAT_PROMPT_CONTENT",
    "super-secret-api-token-hash",
    "ap_secret",
    "passwordHash",
    "password_hash",
  ]) {
    assert.ok(!detailText.includes(forbidden), `response must not contain ${forbidden}`);
  }

  // Billing
  const { value: billRes } = await actAs(ADMIN_ID, () => billingRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/billing")), { session, cookies });
  assert.equal(billRes?.status, 200);
  const bill = await billRes!.json();
  assert.equal(bill.summary.totalTopupMicros, 15_000_000);
  assert.equal(bill.summary.totalRefundMicros, 0);
  assert.equal(bill.summary.totalManualAdjustmentMicros, 0);
  assert.equal(bill.summary.totalBalanceMicros, 13_000_000); // 8.8M + 4.2M
  assert.equal(bill.topups.length, 2);
  assert.equal(bill.refunds.length, 0);

  // AI Cost: costMicros IS NULL counted separately, never treated as 0
  const { value: aiRes } = await actAs(ADMIN_ID, () => aiCostRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/ai-cost")), { session, cookies });
  assert.equal(aiRes?.status, 200);
  const ai = await aiRes!.json();
  assert.equal(ai.totals.aiCostMicros, 950_000); // 400k + 300k + 250k
  assert.equal(ai.totals.knownCostRuns, 3);
  assert.equal(ai.totals.missingCostRuns, 2);
  assert.equal(ai.totals.customerChargeMicros, 2_000_000);

  const normalRow = ai.byUser.find((u: { userId: string }) => u.userId === NORMAL_ID);
  assert.ok(normalRow);
  assert.equal(normalRow.aiCostMicros, 700_000);
  assert.equal(normalRow.knownCostRuns, 2);
  assert.equal(normalRow.missingCostRuns, 1);
  assert.equal(normalRow.customerChargeMicros, 1_200_000);

  const spaceAdminRow = ai.byUser.find((u: { userId: string }) => u.userId === SPACE_ADMIN_ID);
  assert.ok(spaceAdminRow);
  assert.equal(spaceAdminRow.aiCostMicros, 250_000);
  assert.equal(spaceAdminRow.knownCostRuns, 1);
  assert.equal(spaceAdminRow.missingCostRuns, 1);
  assert.equal(spaceAdminRow.customerChargeMicros, 800_000);

  const totalMissingByDay = ai.byDay.reduce((sum: number, d: { missingCostRuns: number }) => sum + d.missingCostRuns, 0);
  assert.equal(totalMissingByDay, 2);
});

test("2FA cookie becomes invalid when sessionVersion, loginId, userId, signature, or expiry fails", async () => {
  const now = new Date("2027-01-01T12:00:00Z");
  const cookie = siteAdmin.signSiteAdminCookie(ADMIN_ID, 0, "login-a", now);
  assert.equal(siteAdmin.verifySiteAdminCookie(cookie, ADMIN_ID, 0, "login-a", now), true);
  assert.equal(siteAdmin.verifySiteAdminCookie(cookie, ADMIN_ID, 1, "login-a", now), false);
  assert.equal(siteAdmin.verifySiteAdminCookie(cookie, ADMIN_ID, 0, "login-b", now), false);
  assert.equal(siteAdmin.verifySiteAdminCookie(cookie, NORMAL_ID, 0, "login-a", now), false);
  assert.equal(siteAdmin.verifySiteAdminCookie(cookie, ADMIN_ID, 0, "login-a", new Date(now.getTime() + siteAdmin.SESSION_TTL_MS + 1)), false);
  const [payload, sig] = cookie.split(".");
  const badSig = (sig[0] === "a" ? "b" : "a") + sig.slice(1);
  assert.equal(siteAdmin.verifySiteAdminCookie(`${payload}.${badSig}`, ADMIN_ID, 0, "login-a", now), false);
});

test("R1-1: Stripe refunds/disputes (adjustment with ref), manual adjustments (adjustment without ref), AI-error refunds deducted from net charges, and ledger reconciliation", async () => {
  // Add Stripe refund (-$4), then dispute/refund partial reversal (+$1.50 -> net -$2.50) on NORMAL_ID's payment, and a manual adjustment (+$1.50) on SPACE_ADMIN_ID
  await withTransaction(async (tx) => {
    await setTakenBack(tx, { userId: NORMAL_ID, paymentId: "stripe:pi_1", micros: 4_000_000, reason: "refund" });
    await setTakenBack(tx, { userId: NORMAL_ID, paymentId: "stripe:pi_1", micros: 2_500_000, reason: "dispute" });
    await tx.execute(sql`select post_to_ledger(${SPACE_ADMIN_ID}, 'adjustment', ${1_500_000}::bigint, ${"manual:promo-1"}, ${"trial"}, ${null}, false)`);
  });

  const [ov, bill, ai, detail] = await Promise.all([
    siteAdminData.getSiteAdminOverview(),
    siteAdminData.getSiteAdminBilling(),
    siteAdminData.getSiteAdminAiCost("UTC", 30),
    siteAdminData.getSiteAdminUserDetail(NORMAL_ID),
  ]);

  // Billing refunds must reflect ONLY Stripe refund/dispute (adjustment with ref), keeping real signs (-$4 and +$1.50 -> net $2.50), NOT AI-error refund
  assert.equal(bill.summary.totalTopupMicros, 15_000_000);
  assert.equal(bill.summary.totalRefundMicros, 2_500_000);
  assert.equal(bill.refunds.some((r) => r.ref === "stripe:pi_1" && r.micros === -4_000_000), true);
  assert.equal(bill.refunds.some((r) => r.ref === "stripe:pi_1" && r.micros === 1_500_000), true);
  assert.equal(bill.refunds.some((r) => r.ref === "msg-1"), false);

  // Manual adjustments (adjustment without ref) must be tracked separately
  assert.equal(bill.summary.totalManualAdjustmentMicros, 1_500_000);
  assert.equal(bill.manualAdjustments.some((r) => r.ref === null && r.micros === 1_500_000), true);

  // Overview and AI cost customerChargeMicros must deduct the refunded $2.50 AI error turn:
  // NORMAL_ID net = 2.5 - 2.5 + 1.2 = 1.2; SPACE_ADMIN_ID net = 0.8; total net = 2.0
  assert.equal(ov.totalChargeMicros, 2_000_000);
  assert.equal(ai.totals.customerChargeMicros, 2_000_000);
  const normalAi = ai.byUser.find((u) => u.userId === NORMAL_ID);
  assert.equal(normalAi?.customerChargeMicros, 1_200_000);

  // User detail recentCharges must mark refunded charges
  const refundedCharge = detail?.recentCharges.find((c) => c.micros === -2_500_000);
  const keptCharge = detail?.recentCharges.find((c) => c.micros === -1_200_000);
  assert.equal(refundedCharge?.refunded, true);
  assert.equal(keptCharge?.refunded, false);

  // Full ledger reconciliation: topups - stripeRefunds + manualAdjustments - netCharges === totalBalance
  const expectedBalance =
    bill.summary.totalTopupMicros -
    bill.summary.totalRefundMicros +
    bill.summary.totalManualAdjustmentMicros -
    ov.totalChargeMicros;
  assert.equal(expectedBalance, bill.summary.totalBalanceMicros);
  assert.equal(await balanceOf(NORMAL_ID) + await balanceOf(SPACE_ADMIN_ID), bill.summary.totalBalanceMicros);
});

test("R1-2: Concurrent verifySiteAdminOtp allows the same 6-digit OTP to succeed at most once", async () => {
  let sentCode = "";
  const fetchMock = mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
    sentCode = extractCodeFromMailBody(payload.text ?? "");
    return Response.json({ id: "mail-race-1" });
  });
  try {
    const sendRes = await siteAdmin.sendSiteAdminOtp({ id: ADMIN_ID, email: ADMIN_EMAIL }, new Headers());
    assert.equal(sendRes.ok, true);

    const user = { id: ADMIN_ID, email: ADMIN_EMAIL, sessionVersion: 0, loginId: "login-race-1" };
    const results = await Promise.all([
      siteAdmin.verifySiteAdminOtp(user, sentCode),
      siteAdmin.verifySiteAdminOtp(user, sentCode),
      siteAdmin.verifySiteAdminOtp(user, sentCode),
    ]);
    const okCount = results.filter((r) => r.ok).length;
    const expiredCount = results.filter((r) => !r.ok && r.reason === "expired").length;
    assert.equal(okCount, 1, `same OTP must succeed exactly once, got ${okCount}`);
    assert.equal(expiredCount, 2);
  } finally {
    fetchMock.mock.restore();
  }
});

test("R1-3: Concurrent wrong OTP attempts atomically invalidate on the 5th failure and reject subsequent right code", async () => {
  let sentCode = "";
  const fetchMock = mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
    sentCode = extractCodeFromMailBody(payload.text ?? "");
    return Response.json({ id: "mail-race-2" });
  });
  try {
    await siteAdmin.sendSiteAdminOtp({ id: ADMIN_ID, email: ADMIN_EMAIL }, new Headers());
    const wrong = sentCode === "000000" ? "111111" : "000000";
    const user = { id: ADMIN_ID, email: ADMIN_EMAIL, sessionVersion: 0, loginId: "login-race-2" };

    const results = await Promise.all(
      Array.from({ length: 8 }, () => siteAdmin.verifySiteAdminOtp(user, wrong)),
    );
    const remainingList = results
      .filter((r): r is { ok: false; reason: "wrong"; remaining: number } => !r.ok && r.reason === "wrong")
      .map((r) => r.remaining)
      .sort((a, b) => a - b);
    const invalidatedCount = results.filter((r) => !r.ok && r.reason === "invalidated").length;
    const expiredCount = results.filter((r) => !r.ok && r.reason === "expired").length;

    assert.deepEqual(remainingList, [1, 2, 3, 4], `expected unique remaining [1,2,3,4], got ${JSON.stringify(remainingList)}`);
    assert.equal(invalidatedCount, 1);
    assert.equal(expiredCount, 3);

    // Right code and another wrong code MUST both be rejected without restarting the counter
    const afterWrongRight = await siteAdmin.verifySiteAdminOtp(user, sentCode);
    assert.equal(afterWrongRight.ok, false);
    assert.equal(afterWrongRight.reason, "expired");
    const afterWrongAgain = await siteAdmin.verifySiteAdminOtp(user, wrong);
    assert.equal(afterWrongAgain.ok, false);
    assert.equal(afterWrongAgain.reason, "expired");

    const remainingTokens = await db.select().from(verificationTokens).where(eq(verificationTokens.identifier, `site-admin-otp:${ADMIN_ID}`));
    assert.equal(remainingTokens.length, 0);
  } finally {
    fetchMock.mock.restore();
  }
});

test("R1-4: Unverified email user in SITE_ADMIN_EMAILS gets 404 everywhere and cannot send OTP", async () => {
  const { value: u } = await actAs(UNVERIFIED_ADMIN_ID, () => siteAdmin.currentSiteAdminUser());
  assert.equal(u, null);

  await assert.rejects(
    () => actAs(UNVERIFIED_ADMIN_ID, () => siteAdminPage.default({ searchParams: Promise.resolve({}) })),
    isNotFoundError,
  );

  const endpoints: Array<() => Promise<Response>> = [
    () => sendOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/send", { method: "POST" })),
    () => verifyOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/verify", { method: "POST", body: JSON.stringify({ code: "123456" }) })),
    () => overviewRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/overview")),
    () => usersRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/users")),
    () => userDetailRoute.GET(new NextRequest(`http://localhost:3000/api/site-admin/users/${NORMAL_ID}`), { params: Promise.resolve({ id: NORMAL_ID }) }),
    () => billingRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/billing")),
    () => aiCostRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/ai-cost")),
    () => logoutRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/logout", { method: "POST" })),
  ];
  for (const call of endpoints) {
    const { value: res } = await actAs(UNVERIFIED_ADMIN_ID, call);
    assert.equal(res?.status, 404);
  }
});

test("R1-5: Normal sign-out invalidates site-admin 2FA (re-login requires OTP) without breaking normal user sign-out", async () => {
  let sentCode = "";
  const fetchMock = mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
    sentCode = extractCodeFromMailBody(payload.text ?? "");
    return Response.json({ id: "mail-relogin" });
  });
  try {
    // Session 1: real password login -> OTP verify -> 2FA works
    const login1 = await actAs("", () => loginActions.passwordLogin(null, form({ email: ADMIN_EMAIL, password: "secret-pass-1" })), { session: "" });
    assert.ok(login1.session, "password login should issue a session cookie");

    const { value: sendRes } = await actAs(
      ADMIN_ID,
      () => sendOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/send", { method: "POST" })),
      { session: login1.session },
    );
    assert.equal(sendRes?.status, 200);

    const { value: verifyRes } = await actAs(
      ADMIN_ID,
      () => verifyOtpRoute.POST(new NextRequest("http://localhost:3000/api/site-admin/otp/verify", { method: "POST", body: JSON.stringify({ code: sentCode }) })),
      { session: login1.session },
    );
    assert.equal(verifyRes?.status, 200);
    const setCookie = verifyRes!.headers.get("set-cookie") ?? "";
    const match = setCookie.match(/site_admin_2fa=([^;]+)/);
    assert.ok(match, "expected site_admin_2fa cookie");
    const cookieVal = match[1];

    const { value: okRes } = await actAs(
      ADMIN_ID,
      () => overviewRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/overview")),
      { session: login1.session, cookies: { [siteAdmin.SITE_ADMIN_COOKIE]: cookieVal } },
    );
    assert.equal(okRes?.status, 200);

    // Normal Allpage sign-out clears session and site_admin_2fa
    const signedOut = await actAs(
      ADMIN_ID,
      () => auth.signOut({ redirect: false }),
      { session: login1.session, cookies: { [siteAdmin.SITE_ADMIN_COOKIE]: cookieVal } },
    );
    assert.equal(signedOut.session, "");

    // Re-login with password (same sessionVersion=0, new loginId): replaying old 2FA cookie MUST get 403
    const login2 = await actAs("", () => loginActions.passwordLogin(null, form({ email: ADMIN_EMAIL, password: "secret-pass-1" })), { session: "" });
    assert.ok(login2.session);
    const { value: replayRes } = await actAs(
      ADMIN_ID,
      () => overviewRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/overview")),
      { session: login2.session, cookies: { [siteAdmin.SITE_ADMIN_COOKIE]: cookieVal } },
    );
    assert.equal(replayRes?.status, 403, "old 2FA cookie must be rejected after sign-out and re-login");

    // Normal user login & sign-out is unaffected
    const normalLogin = await actAs("", () => loginActions.passwordLogin(null, form({ email: NORMAL_EMAIL, password: "secret-pass-2" })), { session: "" });
    assert.ok(normalLogin.session);
    const normalOut = await actAs(NORMAL_ID, () => auth.signOut({ redirect: false }), { session: normalLogin.session });
    assert.equal(normalOut.session, "");
  } finally {
    fetchMock.mock.restore();
  }
});
