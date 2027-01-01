import { and, eq, isNull, sql } from "drizzle-orm";
import { db, withTransaction, type Tx } from "@/lib/db";
import { apiTokens, decks, siteAdminLogs, users } from "@/lib/db/schema";
import { abortUserLocalTurns } from "@/lib/pages/turn-stop";
import type { SiteAdminUser } from "@/lib/site-admin";

export const SUSPENDED_MESSAGE = "这个账号已被停用。如有疑问请联系 Allpage 支持。";
export const DEFAULT_RESTORE_REASON = "恢复账号";
export const MAX_ADMIN_REASON = 500;

export const isSuspended = (u: { suspendedAt?: Date | null } | null | undefined): boolean => u?.suspendedAt != null;

export const activeUser = isNull(users.suspendedAt);

export async function isUserSuspended(userId: string): Promise<boolean> {
  const [u] = await db.select({ suspendedAt: users.suspendedAt }).from(users).where(eq(users.id, userId)).limit(1);
  return isSuspended(u);
}

/**
 * Acquires FOR SHARE on the user row inside a write transaction and returns true only when the account exists and is
 * not suspended. Serializes against suspendUser's FOR UPDATE lock so no lock or write can slip through after suspend.
 */
export async function isUserActiveForShare(tx: Tx, userId: string): Promise<boolean> {
  const [u] = await tx
    .select({ suspendedAt: users.suspendedAt })
    .from(users)
    .where(eq(users.id, userId))
    .for("share");
  return !!u && u.suspendedAt === null;
}

export type SuspendOutcome =
  | {
      status: "ok";
      user: { id: string; email: string | null; suspendedAt: Date; suspendedReason: string; suspendedBy: string };
      logId: number;
    }
  | { status: "invalid_reason" }
  | { status: "not_found" }
  | { status: "self_forbidden" }
  | { status: "admin_forbidden" }
  | { status: "already_suspended" };

export type RestoreOutcome =
  | { status: "ok"; user: { id: string; email: string | null }; logId: number }
  | { status: "invalid_reason" }
  | { status: "not_found" }
  | { status: "already_active" };

export async function suspendUser(
  actor: Pick<SiteAdminUser, "id" | "email">,
  targetUserId: string,
  rawReason: string,
  now = new Date(),
): Promise<SuspendOutcome> {
  const reason = typeof rawReason === "string" ? rawReason.trim() : "";
  if (!reason || reason.length > MAX_ADMIN_REASON) return { status: "invalid_reason" };

  const outcome = await withTransaction(async (tx): Promise<SuspendOutcome> => {
    const [target] = await tx
      .select({ id: users.id, email: users.email, suspendedAt: users.suspendedAt })
      .from(users)
      .where(eq(users.id, targetUserId))
      .for("update");

    if (!target) return { status: "not_found" };
    if (target.id === actor.id || (target.email && target.email.trim().toLowerCase() === actor.email.trim().toLowerCase())) {
      return { status: "self_forbidden" };
    }
    const { isSiteAdminEmail } = await import("@/lib/site-admin");
    if (isSiteAdminEmail(target.email)) {
      return { status: "admin_forbidden" };
    }
    if (target.suspendedAt !== null) {
      return { status: "already_suspended" };
    }

    await tx
      .update(users)
      .set({
        suspendedAt: now,
        suspendedReason: reason,
        suspendedBy: actor.id,
        sessionVersion: sql`coalesce(${users.sessionVersion}, 0) + 1`,
      })
      .where(eq(users.id, target.id));

    await tx
      .update(apiTokens)
      .set({ revokedAt: now })
      .where(and(eq(apiTokens.userId, target.id), isNull(apiTokens.revokedAt)));

    await tx
      .update(decks)
      .set({ lockedBy: null, lockedUntil: null })
      .where(eq(decks.lockedBy, target.id));

    const [log] = await tx
      .insert(siteAdminLogs)
      .values({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: "suspend",
        targetUserId: target.id,
        targetEmail: target.email,
        reason,
        createdAt: now,
      })
      .returning({ id: siteAdminLogs.id });

    return {
      status: "ok",
      user: {
        id: target.id,
        email: target.email,
        suspendedAt: now,
        suspendedReason: reason,
        suspendedBy: actor.id,
      },
      logId: log.id,
    };
  });

  if (outcome.status === "ok") {
    abortUserLocalTurns(targetUserId);
  }
  return outcome;
}

export async function restoreUser(
  actor: Pick<SiteAdminUser, "id" | "email">,
  targetUserId: string,
  rawReason?: string | null,
  now = new Date(),
): Promise<RestoreOutcome> {
  const trimmed = typeof rawReason === "string" ? rawReason.trim() : "";
  if (trimmed.length > MAX_ADMIN_REASON) return { status: "invalid_reason" };
  const reason = trimmed || DEFAULT_RESTORE_REASON;

  return withTransaction(async (tx): Promise<RestoreOutcome> => {
    const [target] = await tx
      .select({ id: users.id, email: users.email, suspendedAt: users.suspendedAt })
      .from(users)
      .where(eq(users.id, targetUserId))
      .for("update");

    if (!target) return { status: "not_found" };
    if (target.suspendedAt === null) return { status: "already_active" };

    await tx
      .update(users)
      .set({
        suspendedAt: null,
        suspendedReason: null,
        suspendedBy: null,
      })
      .where(eq(users.id, target.id));

    const [log] = await tx
      .insert(siteAdminLogs)
      .values({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: "restore",
        targetUserId: target.id,
        targetEmail: target.email,
        reason,
        createdAt: now,
      })
      .returning({ id: siteAdminLogs.id });

    return {
      status: "ok",
      user: { id: target.id, email: target.email },
      logId: log.id,
    };
  });
}
