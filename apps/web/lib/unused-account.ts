// An account that Google or Microsoft made and nobody has used yet. Someone who meant to open the account they already have gets one by
// pressing the button of another address. It is taken away again when they say so, or it would keep that Google or Microsoft from being added to theirs.
import { and, eq, isNull, notExists, sql, type SQL } from "drizzle-orm";
import { getTableConfig, PgTable, type PgColumn } from "drizzle-orm/pg-core";
import { withTransaction, type Db, type Tx } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { providerOf, type Provider } from "@/lib/oauth/providers";

const { accounts, deckPermissions, generations, orgs, productCards, sessions, siteAdminLogs, users } = schema;

/** In accounts.session_state, which nothing else uses: this link made its account, and the account was never in a space. */
export const UNUSED = "unused";
/** Called by whatever puts someone into a space, in the same transaction. Leaving the space does not bring the mark back. */
export const markUsed = (tx: Tx, userId: string) => tx.update(accounts).set({ session_state: null }).where(eq(accounts.userId, userId));

/** Every column that points at an account, read from the schema, so that a table added later counts too. */
export const POINTING: PgColumn[] = Object.values(schema).filter((t) => t instanceof PgTable).filter((t) => (t as unknown) !== accounts && (t as unknown) !== sessions)
  .flatMap((t) => getTableConfig(t).foreignKeys.map((k) => k.reference()).filter((r) => (r.foreignTable as unknown) === users).map((r) => r.columns[0] as PgColumn));
/** Those that hold an account's id and do not point at it. unused-account.test.ts finds any that is missing here. */
export const LOOSE = (id: string): [PgTable, SQL][] => [
  [generations, eq(generations.userId, id)],
  [productCards, eq(productCards.approvedBy, id)],
  [deckPermissions, and(eq(deckPermissions.principalKind, "user"), eq(deckPermissions.principalId, id))!],
  [orgs, sql`${orgs.settings}->>'personalOf' = ${id}`],
  [users, eq(users.suspendedBy, id)],
  [siteAdminLogs, eq(siteAdminLogs.actorUserId, id)],
  [siteAdminLogs, eq(siteAdminLogs.targetUserId, id)],
];

/** The provider that made this account, if nothing was ever done with the account. */
export async function unusedSince(on: Db | Tx, id: string): Promise<Provider | null> {
  const [made] = await on.select({ provider: accounts.provider }).from(accounts).innerJoin(users, eq(users.id, accounts.userId)).where(and(
    eq(users.id, id), eq(accounts.session_state, UNUSED),
    isNull(users.passwordHash), isNull(users.pendingEmail), isNull(users.monthlyAlertMicros), isNull(users.suspendedAt), eq(users.plan, "free"),
    ...[...POINTING.map((c): [PgTable, SQL] => [c.table as PgTable, eq(c, id)]), ...LOOSE(id)].map(([table, whose]) => notExists(on.select({ one: sql`1` }).from(table).where(whose))),
  )).limit(1);
  return made ? providerOf(made.provider) : null;
}

/** Takes the account away if it is unused, and says which provider is free again. `version`: the sign-in that asks for it, which a new password ends. */
export async function removeUnused(id: string, version: number): Promise<Provider | null> {
  return withTransaction(async (tx) => {
    // whatever is written for this account elsewhere points at this row, so it waits here until the account is gone, or was here first and is found
    const [u] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, id), eq(sql`coalesce(${users.sessionVersion}, 0)`, version))).for("update");
    const by = u ? await unusedSince(tx, id) : null;
    if (by) await tx.delete(users).where(eq(users.id, id));
    return by;
  });
}
