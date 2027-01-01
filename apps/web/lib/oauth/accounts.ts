// Which account someone from Google or Microsoft gets. They are known by the provider's own id for them (Identity.id). An email address
// decides only once, when nobody has that id yet.
import { and, eq, inArray, sql } from "drizzle-orm";
import { activeUser, isSuspended } from "@/lib/account-status";
import { db, withTransaction, type Tx } from "@/lib/db";
import { accounts, users } from "@/lib/db/schema";
import { UNUSED } from "@/lib/unused-account";
import { ALL, providerOf, PROVIDERS, type Identity, type Link, type Provider } from "./providers";

/** `in`: the id has an account now. Everything else is why not, and then nothing was written. */
export type Entered = "in" | "no-email" | "other-way" | "suspended";
export type Bound = "in" | "ended" | "taken" | "already";

const row = (userId: string, by: Provider, who: Identity) => ({ userId, type: "oidc" as const, provider: PROVIDERS[by].authJs, providerAccountId: who.id });
async function ownerOf(tx: Tx, by: Provider, who: Identity): Promise<string | undefined> {
  const [a] = await tx.select({ userId: accounts.userId }).from(accounts).where(and(eq(accounts.provider, PROVIDERS[by].authJs), eq(accounts.providerAccountId, who.id)));
  return a?.userId;
}
async function ownerSuspended(tx: Tx, userId: string): Promise<boolean> {
  const [u] = await tx.select({ suspendedAt: users.suspendedAt }).from(users).where(eq(users.id, userId)).limit(1);
  return isSuspended(u);
}
const has = async (tx: Tx, userId: string, by: Provider) => (await tx.select({ id: accounts.userId }).from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.provider, PROVIDERS[by].authJs)))).length > 0;

/** Someone signs in. Their account and its link to the provider are made together or not at all. */
export async function enter(by: Provider, who: Identity): Promise<Entered> {
  return withTransaction(async (tx) => {
    // the second time round is for someone who signs in twice at once: the first of the two has made the account meanwhile
    for (let tries = 0; tries < 2; tries++) {
      const owned = await ownerOf(tx, by, who);
      if (owned) return (await ownerSuspended(tx, owned)) ? "suspended" : "in";
      if (!who.email) return "no-email";
      const [u] = await tx.select({ id: users.id, emailVerified: users.emailVerified, suspendedAt: users.suspendedAt }).from(users).where(eq(users.email, who.email)).for("update");
      if (u) {
        const ownedNow = await ownerOf(tx, by, who);
        if (ownedNow) return (await ownerSuspended(tx, ownedNow)) ? "suspended" : "in";
        // The mailbox has to be proven on both sides. Here, because the account may be a stranger's who registered with this address.
        if (!who.proven || !u.emailVerified || await has(tx, u.id, by)) return "other-way";
        if (isSuspended(u)) return "suspended";
        await tx.insert(accounts).values(row(u.id, by, who));
        return "in";
      }
      const [made] = await tx.insert(users).values({ email: who.email, name: who.name, emailVerified: who.proven ? new Date() : null }).onConflictDoNothing({ target: users.email }).returning();
      if (!made) continue;
      await tx.insert(accounts).values({ ...row(made.id, by, who), session_state: UNUSED });
      return "in";
    }
    throw new Error("the address is neither free nor taken");
  });
}

/** Someone who gave their password on the account page adds a provider. `version`: the sign-in they did it with, which a new password ends. */
export async function bind(user: Link, by: Provider, who: Identity): Promise<Bound> {
  return withTransaction(async (tx) => {
    const [u] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, user.user), eq(sql`coalesce(${users.sessionVersion}, 0)`, user.version), activeUser)).for("update");
    if (!u) return "ended";
    const owner = await ownerOf(tx, by, who);
    if (owner) return owner === u.id ? "in" : "taken";
    if (await has(tx, u.id, by)) return "already";
    const [made] = await tx.insert(accounts).values(row(u.id, by, who)).onConflictDoNothing().returning();
    return made ? "in" : "taken";
  });
}

/** The providers an account can be entered with. */
export async function boundTo(userId: string): Promise<Provider[]> {
  const found = await db.select({ provider: accounts.provider }).from(accounts).where(and(eq(accounts.userId, userId), inArray(accounts.provider, ALL.map((by) => PROVIDERS[by].authJs))));
  return ALL.filter((by) => found.some((a) => providerOf(a.provider) === by));
}
/** Their names, for a sentence. */
export const namesOf = (all: Provider[]) => all.map((by) => PROVIDERS[by].name).join(" + ");
