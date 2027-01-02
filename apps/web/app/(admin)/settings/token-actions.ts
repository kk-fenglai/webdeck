"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { db, withTransaction } from "@/lib/db";
import { apiTokens, users } from "@/lib/db/schema";
import { logFailure, notSaved, writeRefused, type UserError } from "@/lib/errors";
import { loginUrl } from "@/lib/next-path";
import { currentUser, requireMembership, requireSpace } from "@/lib/tenant";
import { disconnect } from "@/lib/connect/connections";
import { MAX_TOKENS, newToken } from "@/lib/api-tokens";
import { msg, type Message } from "@/lib/i18n/errors";

/** Makes an access token for the caller. The token itself is returned here and nowhere else, ever. */
export async function createApiToken(space: string, name: string): Promise<{ ok: true; token: string } | { ok: false; error: Message }> {
  const m = await requireSpace(space), user = await currentUser();
  if (!user) redirect(loginUrl("/settings/account"));
  const label = String(name ?? "").trim().slice(0, 60);
  if (!label) return { ok: false, error: msg("token.name") };
  const live = await db.select({ id: apiTokens.id }).from(apiTokens)
    .where(and(eq(apiTokens.userId, m.user.id), eq(apiTokens.orgId, m.org.id), isNull(apiTokens.revokedAt)));
  if (live.length >= MAX_TOKENS) return { ok: false, error: msg("token.limit") };
  const { token, hash, prefix } = newToken();
  const made = await withTransaction(async (tx): Promise<boolean> => {
    // whatever ends this sign-in meanwhile also revokes the account's tokens, and must not miss this one
    const [u] = await tx.select({ sessionVersion: users.sessionVersion }).from(users).where(eq(users.id, m.user.id)).for("update");
    if (u?.sessionVersion !== user.sessionVersion) return false;
    await tx.insert(apiTokens).values({ userId: m.user.id, orgId: m.org.id, name: label, hash, prefix });
    return true;
  }).catch(notSaved(msg("project.create"), msg("token.unknown"))).catch((e: UserError) => e.said);
  if (typeof made === "object") return { ok: false, error: made };
  if (!made) redirect(loginUrl("/settings/account"));
  revalidatePath("/settings/account");
  return { ok: true, token };
}

/** Revokes one of the caller's own tokens. Pages made with it stay. */
export async function revokeApiToken(id: string): Promise<void> {
  const m = await requireMembership();
  await db.update(apiTokens).set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, String(id)), eq(apiTokens.userId, m.user.id), isNull(apiTokens.revokedAt)));
  revalidatePath("/settings/account");
}

/** Ends the connection of an app the caller signed in to. Pages made with it stay. */
export async function disconnectApp(id: string): Promise<{ ok: true } | { ok: false; error: Message }> {
  const m = await requireMembership();
  try {
    await disconnect(m.user.id, String(id));
  } catch (e) {
    logFailure("failed", e, { stage: "save" });
    return { ok: false, error: writeRefused(e) ? msg("app.disconnect") : msg("step.unknown") };
  }
  revalidatePath("/settings/account");
  return { ok: true };
}
