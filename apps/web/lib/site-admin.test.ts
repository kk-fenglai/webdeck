import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "./db";
import { apiTokens, balances, deckMessages, decks, generations, ledger, members, orgs, rateLimits, users, verificationTokens } from "./db/schema";
import { charge, refund, topUp } from "./ledger";
import { hashUserPassword } from "./password";

process.env.RESEND_API_KEY = "fake-resend-key";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";

let siteAdmin: typeof import("./site-admin");
let siteAdminData: typeof import("./site-admin-data");
let sendOtpRoute: typeof import("../app/api/site-admin/otp/send/route");
let verifyOtpRoute: typeof import("../app/api/site-admin/otp/verify/route");
let overviewRoute: typeof import("../app/api/site-admin/overview/route");
let usersRoute: typeof import("../app/api/site-admin/users/route");
let userDetailRoute: typeof import("../app/api/site-admin/users/[id]/route");
let billingRoute: typeof import("../app/api/site-admin/billing/route");
let aiCostRoute: typeof import("../app/api/site-admin/ai-cost/route");
let siteAdminPage: typeof import("../app/site-admin/page");

const ADMIN_ID = "u-site-admin";
const NORMAL_ID = "u-normal";
const SPACE_ADMIN_ID = "u-space-admin";
const ADMIN_EMAIL = "owner-test@example.com";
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
    siteAdmin,
    siteAdminData,
    sendOtpRoute,
    verifyOtpRoute,
    overviewRoute,
    usersRoute,
    userDetailRoute,
    billingRoute,
    aiCostRoute,
    siteAdminPage,
  ] = await Promise.all([
    import("./site-admin"),
    import("./site-admin-data"),
    import("../app/api/site-admin/otp/send/route"),
    import("../app/api/site-admin/otp/verify/route"),
    import("../app/api/site-admin/overview/route"),
    import("../app/api/site-admin/users/route"),
    import("../app/api/site-admin/users/[id]/route"),
    import("../app/api/site-admin/billing/route"),
    import("../app/api/site-admin/ai-cost/route"),
    import("../app/site-admin/page"),
  ]);

  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60_000);

  await db.insert(users).values([
    { id: ADMIN_ID, email: ADMIN_EMAIL, name: "Site Owner", plan: "paid", passwordHash: await hashUserPassword("secret-pass-1"), createdAt: daysAgo(45) },
    { id: NORMAL_ID, email: NORMAL_EMAIL, name: "Alice Buyer", plan: "free", passwordHash: await hashUserPassword("secret-pass-2"), createdAt: daysAgo(3) },
    { id: SPACE_ADMIN_ID, email: SPACE_ADMIN_EMAIL, name: "Bob SpaceAdmin", plan: "paid", passwordHash: await hashUserPassword("secret-pass-3"), createdAt: daysAgo(15) },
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
  process.env.SITE_ADMIN_EMAILS = `  ${ADMIN_EMAIL.toUpperCase()} , other-admin@example.com `;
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
      { id: ADMIN_ID, email: ADMIN_EMAIL, sessionVersion: 0 },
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
      const r = await siteAdmin.verifySiteAdminOtp({ id: ADMIN_ID, email: ADMIN_EMAIL, sessionVersion: 0 }, wrongCode);
      assert.equal(r.ok, false);
      assert.equal(r.reason, "wrong");
      assert.equal(r.remaining, 5 - i);
    }
    // 5th wrong attempt invalidates the token immediately
    const fifth = await siteAdmin.verifySiteAdminOtp({ id: ADMIN_ID, email: ADMIN_EMAIL, sessionVersion: 0 }, wrongCode);
    assert.equal(fifth.ok, false);
    assert.equal(fifth.reason, "invalidated");

    // Even the right code no longer works now
    const afterInvalid = await siteAdmin.verifySiteAdminOtp({ id: ADMIN_ID, email: ADMIN_EMAIL, sessionVersion: 0 }, code2);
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
  const cookie = siteAdmin.signSiteAdminCookie(ADMIN_ID, 0);
  const cookies = { [siteAdmin.SITE_ADMIN_COOKIE]: cookie };

  // Overview
  const { value: ovRes } = await actAs(ADMIN_ID, () => overviewRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/overview")), { cookies });
  assert.equal(ovRes?.status, 200);
  const ov = await ovRes!.json();
  assert.equal(ov.totalUsers, 3);
  assert.equal(ov.newUsers7d, 1);
  assert.equal(ov.newUsers30d, 2);
  assert.equal(ov.totalTopupMicros, 15_000_000);
  assert.equal(ov.totalChargeMicros, 4_500_000);

  // Users search
  const { value: usersRes } = await actAs(ADMIN_ID, () => usersRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/users?q=alice")), { cookies });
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
    { cookies },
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
  const { value: billRes } = await actAs(ADMIN_ID, () => billingRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/billing")), { cookies });
  assert.equal(billRes?.status, 200);
  const bill = await billRes!.json();
  assert.equal(bill.summary.totalTopupMicros, 15_000_000);
  assert.equal(bill.summary.totalRefundMicros, 2_500_000);
  assert.equal(bill.summary.totalBalanceMicros, 13_000_000); // 8.8M + 4.2M
  assert.equal(bill.topups.length, 2);
  assert.equal(bill.refunds.length, 1);

  // AI Cost: costMicros IS NULL counted separately, never treated as 0
  const { value: aiRes } = await actAs(ADMIN_ID, () => aiCostRoute.GET(new NextRequest("http://localhost:3000/api/site-admin/ai-cost")), { cookies });
  assert.equal(aiRes?.status, 200);
  const ai = await aiRes!.json();
  assert.equal(ai.totals.aiCostMicros, 950_000); // 400k + 300k + 250k
  assert.equal(ai.totals.knownCostRuns, 3);
  assert.equal(ai.totals.missingCostRuns, 2);
  assert.equal(ai.totals.customerChargeMicros, 4_500_000);

  const normalRow = ai.byUser.find((u: { userId: string }) => u.userId === NORMAL_ID);
  assert.ok(normalRow);
  assert.equal(normalRow.aiCostMicros, 700_000);
  assert.equal(normalRow.knownCostRuns, 2);
  assert.equal(normalRow.missingCostRuns, 1);
  assert.equal(normalRow.customerChargeMicros, 3_700_000);

  const spaceAdminRow = ai.byUser.find((u: { userId: string }) => u.userId === SPACE_ADMIN_ID);
  assert.ok(spaceAdminRow);
  assert.equal(spaceAdminRow.aiCostMicros, 250_000);
  assert.equal(spaceAdminRow.knownCostRuns, 1);
  assert.equal(spaceAdminRow.missingCostRuns, 1);
  assert.equal(spaceAdminRow.customerChargeMicros, 800_000);

  const totalMissingByDay = ai.byDay.reduce((sum: number, d: { missingCostRuns: number }) => sum + d.missingCostRuns, 0);
  assert.equal(totalMissingByDay, 2);
});

test("2FA cookie becomes invalid when sessionVersion changes", async () => {
  const cookie = siteAdmin.signSiteAdminCookie(ADMIN_ID, 0);
  assert.equal(siteAdmin.verifySiteAdminCookie(cookie, ADMIN_ID, 0), true);
  assert.equal(siteAdmin.verifySiteAdminCookie(cookie, ADMIN_ID, 1), false);
  assert.equal(siteAdmin.verifySiteAdminCookie(cookie, NORMAL_ID, 0), false);
});
