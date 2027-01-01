import { and, count, desc, eq, gte, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { balances, decks, generations, ledger, siteAdminLogs, users, type SiteAdminAction } from "@/lib/db/schema";
import { dayIn } from "@/lib/i18n/core";

export type SiteAdminOverview = {
  totalUsers: number;
  newUsers7d: number;
  newUsers30d: number;
  totalTopupMicros: number;
  totalChargeMicros: number;
};

export type SiteAdminUserSummary = {
  id: string;
  email: string | null;
  name: string | null;
  plan: "free" | "paid";
  createdAt: Date;
  suspendedAt: Date | null;
  balanceMicros: number;
  deckCount: number;
};

export type SiteAdminLogEntry = {
  id: number;
  actorUserId: string;
  actorEmail: string;
  action: SiteAdminAction;
  targetUserId: string;
  targetEmail: string | null;
  reason: string;
  createdAt: Date;
};

export type SiteAdminUserCharge = {
  id: number;
  micros: number;
  balanceAfter: number;
  reason: string;
  refunded: boolean;
  createdAt: Date;
};

export type SiteAdminUserDetail = {
  user: SiteAdminUserSummary & {
    suspendedReason: string | null;
    suspendedBy: string | null;
    suspendedByEmail: string | null;
  };
  recentCharges: SiteAdminUserCharge[];
  logs: SiteAdminLogEntry[];
};

export type SiteAdminBillingEntry = {
  id: number;
  userId: string;
  email: string | null;
  name: string | null;
  micros: number;
  balanceAfter: number;
  reason: string;
  ref: string | null;
  createdAt: Date;
};

export type SiteAdminBilling = {
  summary: {
    totalBalanceMicros: number;
    positiveBalanceUsers: number;
    negativeBalanceUsers: number;
    totalTopupMicros: number;
    totalRefundMicros: number;
    totalManualAdjustmentMicros: number;
  };
  topups: SiteAdminBillingEntry[];
  refunds: SiteAdminBillingEntry[];
  manualAdjustments: SiteAdminBillingEntry[];
};

export type SiteAdminAiCostDay = {
  day: string;
  aiCostMicros: number;
  knownCostRuns: number;
  missingCostRuns: number;
  customerChargeMicros: number;
};

export type SiteAdminAiCostUser = {
  userId: string;
  email: string | null;
  name: string | null;
  aiCostMicros: number;
  knownCostRuns: number;
  missingCostRuns: number;
  customerChargeMicros: number;
};

export type SiteAdminAiCost = {
  days: number;
  totals: {
    aiCostMicros: number;
    knownCostRuns: number;
    missingCostRuns: number;
    customerChargeMicros: number;
  };
  byDay: SiteAdminAiCostDay[];
  byUser: SiteAdminAiCostUser[];
};

function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (m) => `\\${m}`);
}

export async function getSiteAdminOverview(now = new Date()): Promise<SiteAdminOverview> {
  const since7d = new Date(now.getTime() - 7 * 24 * 60 * 60_000);
  const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60_000);

  const [userStats, ledgerStats] = await Promise.all([
    db
      .select({
        totalUsers: count(),
        newUsers7d: sql<number>`coalesce(sum(case when ${users.createdAt} >= ${since7d} then 1 else 0 end), 0)::int`,
        newUsers30d: sql<number>`coalesce(sum(case when ${users.createdAt} >= ${since30d} then 1 else 0 end), 0)::int`,
      })
      .from(users),
    db
      .select({
        totalTopupMicros: sql<number>`coalesce(sum(case when ${ledger.kind} = 'topup' then ${ledger.micros} else 0 end), 0)::bigint`,
        totalChargeMicros: sql<number>`coalesce(sum(case when ${ledger.kind} in ('charge', 'refund') then -${ledger.micros} else 0 end), 0)::bigint`,
      })
      .from(ledger),
  ]);

  return {
    totalUsers: Number(userStats[0]?.totalUsers ?? 0),
    newUsers7d: Number(userStats[0]?.newUsers7d ?? 0),
    newUsers30d: Number(userStats[0]?.newUsers30d ?? 0),
    totalTopupMicros: Number(ledgerStats[0]?.totalTopupMicros ?? 0),
    totalChargeMicros: Number(ledgerStats[0]?.totalChargeMicros ?? 0),
  };
}

export async function searchSiteAdminUsers(
  query = "",
  limit = 50,
): Promise<{ users: SiteAdminUserSummary[]; hasMore: boolean }> {
  const q = query.trim();
  const capped = Math.max(1, Math.min(100, limit));
  const pattern = q ? `%${escapeLike(q)}%` : null;

  const fetchedRows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      plan: users.plan,
      createdAt: users.createdAt,
      suspendedAt: users.suspendedAt,
      balanceMicros: sql<number>`coalesce(${balances.micros}, 0)::bigint`,
    })
    .from(users)
    .leftJoin(balances, eq(balances.userId, users.id))
    .where(pattern ? or(ilike(users.email, pattern), ilike(users.name, pattern)) : undefined)
    .orderBy(desc(users.createdAt))
    .limit(capped + 1);

  const hasMore = fetchedRows.length > capped;
  const userRows = hasMore ? fetchedRows.slice(0, capped) : fetchedRows;
  if (userRows.length === 0) return { users: [], hasMore: false };

  const ids = userRows.map((u) => u.id);
  const deckCounts = await db
    .select({ ownerId: decks.ownerId, count: count() })
    .from(decks)
    .where(inArray(decks.ownerId, ids))
    .groupBy(decks.ownerId);

  const countMap = new Map(deckCounts.map((r) => [r.ownerId, Number(r.count)]));
  return {
    users: userRows.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      plan: u.plan,
      createdAt: u.createdAt,
      suspendedAt: u.suspendedAt,
      balanceMicros: Number(u.balanceMicros ?? 0),
      deckCount: countMap.get(u.id) ?? 0,
    })),
    hasMore,
  };
}

export async function getSiteAdminLogs(options: { limit?: number; targetUserId?: string } = {}): Promise<SiteAdminLogEntry[]> {
  const capped = Math.max(1, Math.min(200, options.limit ?? 100));
  const rows = await db
    .select({
      id: siteAdminLogs.id,
      actorUserId: siteAdminLogs.actorUserId,
      actorEmail: siteAdminLogs.actorEmail,
      action: siteAdminLogs.action,
      targetUserId: siteAdminLogs.targetUserId,
      targetEmail: siteAdminLogs.targetEmail,
      reason: siteAdminLogs.reason,
      createdAt: siteAdminLogs.createdAt,
    })
    .from(siteAdminLogs)
    .where(options.targetUserId ? eq(siteAdminLogs.targetUserId, options.targetUserId) : undefined)
    .orderBy(desc(siteAdminLogs.createdAt), desc(siteAdminLogs.id))
    .limit(capped);

  return rows.map((r) => ({
    id: Number(r.id),
    actorUserId: r.actorUserId,
    actorEmail: r.actorEmail,
    action: r.action,
    targetUserId: r.targetUserId,
    targetEmail: r.targetEmail,
    reason: r.reason,
    createdAt: r.createdAt,
  }));
}

export async function getSiteAdminUserDetail(userId: string): Promise<SiteAdminUserDetail | null> {
  const [u] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      plan: users.plan,
      createdAt: users.createdAt,
      suspendedAt: users.suspendedAt,
      suspendedReason: users.suspendedReason,
      suspendedBy: users.suspendedBy,
      balanceId: balances.id,
      balanceMicros: sql<number>`coalesce(${balances.micros}, 0)::bigint`,
    })
    .from(users)
    .leftJoin(balances, eq(balances.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);

  if (!u) return null;

  const [deckCountRows, recentCharges, logs, actorRows] = await Promise.all([
    db.select({ count: count() }).from(decks).where(eq(decks.ownerId, userId)),
    u.balanceId !== null
      ? db
          .select({
            id: ledger.id,
            micros: ledger.micros,
            balanceAfter: ledger.balanceAfter,
            reason: ledger.reason,
            ref: ledger.ref,
            createdAt: ledger.createdAt,
          })
          .from(ledger)
          .where(and(eq(ledger.balanceId, u.balanceId), eq(ledger.kind, "charge")))
          .orderBy(desc(ledger.id))
          .limit(50)
      : Promise.resolve([]),
    getSiteAdminLogs({ targetUserId: userId, limit: 50 }),
    u.suspendedBy
      ? db.select({ email: users.email }).from(users).where(eq(users.id, u.suspendedBy)).limit(1)
      : Promise.resolve([]),
  ]);

  const chargeRefs = recentCharges.map((r) => r.ref).filter((ref): ref is string => Boolean(ref));
  const refundedRefs = new Set<string>();
  if (u.balanceId !== null && chargeRefs.length > 0) {
    const refundedRows = await db
      .select({ ref: ledger.ref })
      .from(ledger)
      .where(and(eq(ledger.balanceId, u.balanceId), eq(ledger.kind, "refund"), inArray(ledger.ref, chargeRefs)));
    for (const r of refundedRows) {
      if (r.ref) refundedRefs.add(r.ref);
    }
  }

  const latestSuspendLog = logs.find((l) => l.action === "suspend");
  const suspendedByEmail = u.suspendedAt
    ? (actorRows[0]?.email ?? latestSuspendLog?.actorEmail ?? null)
    : null;

  return {
    user: {
      id: u.id,
      email: u.email,
      name: u.name,
      plan: u.plan,
      createdAt: u.createdAt,
      suspendedAt: u.suspendedAt,
      suspendedReason: u.suspendedReason,
      suspendedBy: u.suspendedBy,
      suspendedByEmail,
      balanceMicros: Number(u.balanceMicros ?? 0),
      deckCount: Number(deckCountRows[0]?.count ?? 0),
    },
    recentCharges: recentCharges.map((r) => ({
      id: Number(r.id),
      micros: Number(r.micros),
      balanceAfter: Number(r.balanceAfter),
      reason: r.reason,
      refunded: Boolean(r.ref && refundedRefs.has(r.ref)),
      createdAt: r.createdAt,
    })),
    logs,
  };
}

export async function getSiteAdminBilling(limit = 50): Promise<SiteAdminBilling> {
  const capped = Math.max(1, Math.min(100, limit));

  const [balanceStats, ledgerStats, topupRows, refundRows, manualAdjustmentRows] = await Promise.all([
    db
      .select({
        totalBalanceMicros: sql<number>`coalesce(sum(${balances.micros}), 0)::bigint`,
        positiveBalanceUsers: sql<number>`coalesce(sum(case when ${balances.micros} > 0 then 1 else 0 end), 0)::int`,
        negativeBalanceUsers: sql<number>`coalesce(sum(case when ${balances.micros} < 0 then 1 else 0 end), 0)::int`,
      })
      .from(balances),
    db
      .select({
        totalTopupMicros: sql<number>`coalesce(sum(case when ${ledger.kind} = 'topup' then ${ledger.micros} else 0 end), 0)::bigint`,
        totalRefundMicros: sql<number>`coalesce(-sum(case when ${ledger.kind} = 'adjustment' and coalesce(${ledger.ref}, '') <> '' then ${ledger.micros} else 0 end), 0)::bigint`,
        totalManualAdjustmentMicros: sql<number>`coalesce(sum(case when ${ledger.kind} = 'adjustment' and coalesce(${ledger.ref}, '') = '' then ${ledger.micros} else 0 end), 0)::bigint`,
      })
      .from(ledger),
    db
      .select({
        id: ledger.id,
        userId: balances.userId,
        email: users.email,
        name: users.name,
        micros: ledger.micros,
        balanceAfter: ledger.balanceAfter,
        reason: ledger.reason,
        ref: ledger.ref,
        createdAt: ledger.createdAt,
      })
      .from(ledger)
      .innerJoin(balances, eq(balances.id, ledger.balanceId))
      .innerJoin(users, eq(users.id, balances.userId))
      .where(eq(ledger.kind, "topup"))
      .orderBy(desc(ledger.id))
      .limit(capped),
    db
      .select({
        id: ledger.id,
        userId: balances.userId,
        email: users.email,
        name: users.name,
        micros: ledger.micros,
        balanceAfter: ledger.balanceAfter,
        reason: ledger.reason,
        ref: ledger.ref,
        createdAt: ledger.createdAt,
      })
      .from(ledger)
      .innerJoin(balances, eq(balances.id, ledger.balanceId))
      .innerJoin(users, eq(users.id, balances.userId))
      .where(and(eq(ledger.kind, "adjustment"), sql`coalesce(${ledger.ref}, '') <> ''`))
      .orderBy(desc(ledger.id))
      .limit(capped),
    db
      .select({
        id: ledger.id,
        userId: balances.userId,
        email: users.email,
        name: users.name,
        micros: ledger.micros,
        balanceAfter: ledger.balanceAfter,
        reason: ledger.reason,
        ref: ledger.ref,
        createdAt: ledger.createdAt,
      })
      .from(ledger)
      .innerJoin(balances, eq(balances.id, ledger.balanceId))
      .innerJoin(users, eq(users.id, balances.userId))
      .where(and(eq(ledger.kind, "adjustment"), sql`coalesce(${ledger.ref}, '') = ''`))
      .orderBy(desc(ledger.id))
      .limit(capped),
  ]);

  const mapRow = (r: (typeof topupRows)[number]): SiteAdminBillingEntry => ({
    id: Number(r.id),
    userId: r.userId,
    email: r.email,
    name: r.name,
    micros: Number(r.micros),
    balanceAfter: Number(r.balanceAfter),
    reason: r.reason,
    ref: r.ref,
    createdAt: r.createdAt,
  });

  return {
    summary: {
      totalBalanceMicros: Number(balanceStats[0]?.totalBalanceMicros ?? 0),
      positiveBalanceUsers: Number(balanceStats[0]?.positiveBalanceUsers ?? 0),
      negativeBalanceUsers: Number(balanceStats[0]?.negativeBalanceUsers ?? 0),
      totalTopupMicros: Number(ledgerStats[0]?.totalTopupMicros ?? 0),
      totalRefundMicros: Number(ledgerStats[0]?.totalRefundMicros ?? 0),
      totalManualAdjustmentMicros: Number(ledgerStats[0]?.totalManualAdjustmentMicros ?? 0),
    },
    topups: topupRows.map(mapRow),
    refunds: refundRows.map(mapRow),
    manualAdjustments: manualAdjustmentRows.map(mapRow),
  };
}

export async function getSiteAdminAiCost(timeZone = "UTC", days = 30, now = new Date()): Promise<SiteAdminAiCost> {
  const windowDays = Math.max(1, Math.min(365, days));
  const since = new Date(now.getTime() - windowDays * 24 * 60 * 60_000);

  const [genRows, chargeRows] = await Promise.all([
    db
      .select({
        userId: generations.userId,
        costMicros: generations.costMicros,
        createdAt: generations.createdAt,
      })
      .from(generations)
      .where(gte(generations.createdAt, since)),
    db
      .select({
        userId: balances.userId,
        micros: ledger.micros,
        createdAt: ledger.createdAt,
      })
      .from(ledger)
      .innerJoin(balances, eq(balances.id, ledger.balanceId))
      .where(and(inArray(ledger.kind, ["charge", "refund"]), gte(ledger.createdAt, since))),
  ]);

  const byDayMap = new Map<string, SiteAdminAiCostDay>();
  const byUserMap = new Map<string, { aiCostMicros: number; knownCostRuns: number; missingCostRuns: number; customerChargeMicros: number }>();

  const ensureDay = (day: string) => {
    let row = byDayMap.get(day);
    if (!row) {
      row = { day, aiCostMicros: 0, knownCostRuns: 0, missingCostRuns: 0, customerChargeMicros: 0 };
      byDayMap.set(day, row);
    }
    return row;
  };

  const ensureUser = (userId: string) => {
    let row = byUserMap.get(userId);
    if (!row) {
      row = { aiCostMicros: 0, knownCostRuns: 0, missingCostRuns: 0, customerChargeMicros: 0 };
      byUserMap.set(userId, row);
    }
    return row;
  };

  let totalAiCostMicros = 0;
  let totalKnownCostRuns = 0;
  let totalMissingCostRuns = 0;
  let totalCustomerChargeMicros = 0;

  for (const g of genRows) {
    const day = dayIn(timeZone, g.createdAt);
    const dRow = ensureDay(day);
    const uKey = g.userId ?? "(unknown)";
    const uRow = ensureUser(uKey);

    if (g.costMicros === null) {
      dRow.missingCostRuns += 1;
      uRow.missingCostRuns += 1;
      totalMissingCostRuns += 1;
    } else {
      const cost = Number(g.costMicros);
      dRow.aiCostMicros += cost;
      dRow.knownCostRuns += 1;
      uRow.aiCostMicros += cost;
      uRow.knownCostRuns += 1;
      totalAiCostMicros += cost;
      totalKnownCostRuns += 1;
    }
  }

  for (const c of chargeRows) {
    const paid = -Number(c.micros);
    const day = dayIn(timeZone, c.createdAt);
    const dRow = ensureDay(day);
    const uRow = ensureUser(c.userId);
    dRow.customerChargeMicros += paid;
    uRow.customerChargeMicros += paid;
    totalCustomerChargeMicros += paid;
  }

  const realUserIds = [...byUserMap.keys()].filter((id) => id !== "(unknown)");
  const userMeta = realUserIds.length
    ? await db
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(inArray(users.id, realUserIds))
    : [];
  const metaMap = new Map(userMeta.map((u) => [u.id, u]));

  const byDay = [...byDayMap.values()].sort((a, b) => b.day.localeCompare(a.day));
  const byUser: SiteAdminAiCostUser[] = [...byUserMap.entries()]
    .map(([userId, stats]) => {
      const meta = metaMap.get(userId);
      return {
        userId,
        email: meta?.email ?? null,
        name: meta?.name ?? null,
        ...stats,
      };
    })
    .sort((a, b) => b.customerChargeMicros + b.aiCostMicros - (a.customerChargeMicros + a.aiCostMicros));

  return {
    days: windowDays,
    totals: {
      aiCostMicros: totalAiCostMicros,
      knownCostRuns: totalKnownCostRuns,
      missingCostRuns: totalMissingCostRuns,
      customerChargeMicros: totalCustomerChargeMicros,
    },
    byDay,
    byUser,
  };
}
