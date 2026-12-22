"use server";
import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiTokens } from "@/lib/db/schema";
import { requireMembership, requireSpace } from "@/lib/tenant";
import { MAX_TOKENS, newToken } from "@/lib/api-tokens";

/** Makes an access token for the caller. The token itself is returned here and nowhere else, ever. */
export async function createApiToken(space: string, name: string): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const m = await requireSpace(space);
  const label = String(name ?? "").trim().slice(0, 60);
  if (!label) return { ok: false, error: "请给令牌起个名字" };
  const live = await db.select({ id: apiTokens.id }).from(apiTokens)
    .where(and(eq(apiTokens.userId, m.user.id), eq(apiTokens.orgId, m.org.id), isNull(apiTokens.revokedAt)));
  if (live.length >= MAX_TOKENS) return { ok: false, error: "令牌数量已到上限，请先撤销不用的" };
  const { token, hash, prefix } = newToken();
  await db.insert(apiTokens).values({ userId: m.user.id, orgId: m.org.id, name: label, hash, prefix });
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
