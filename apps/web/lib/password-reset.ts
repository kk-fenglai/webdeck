// A link by mail that sets a new password. It is kept in Auth.js's table of sign-in links, under a name no address can have,
// so neither kind of link opens the other's door.
import { randomBytes } from "node:crypto";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import { hashEmailToken } from "@/lib/account";
import { replacePassword } from "@/lib/account-password";
import { db, withTransaction } from "@/lib/db";
import { users, verificationTokens as links } from "@/lib/db/schema";
import { hashUserPassword } from "@/lib/password";

export const RESET_MINUTES = 30;

/** Whose password a link sets, and which one: once that is changed, in any way, every link sent before is over. */
type For = { email: string; version: number };
const KIND = "password-reset";
const nameOf = ({ email, version }: For) => JSON.stringify([KIND, email, version]);
function readName(name: string): For | null {
  if (!name.startsWith(`["${KIND}",`)) return null;
  const [, email, version] = JSON.parse(name) as [string, string, number];
  return { email, version };
}

const live = (token: string) => and(eq(links.token, hashEmailToken(token)), gt(links.expires, new Date()));
const account = ({ email, version }: For) => and(eq(users.email, email), eq(sql`coalesce(${users.sessionVersion}, 0)`, version));

/** The token of a new link for the account with this address, or null when there is none. Only its hash is stored. */
export async function newReset(email: string): Promise<string | null> {
  const [u] = await db.select({ version: users.sessionVersion }).from(users).where(eq(users.email, email)).limit(1);
  if (!u) return null;
  const identifier = nameOf({ email, version: u.version ?? 0 }), token = randomBytes(32).toString("base64url"), now = Date.now();
  await db.delete(links).where(and(eq(links.identifier, identifier), lte(links.expires, new Date(now))));
  await db.insert(links).values({ identifier, token: hashEmailToken(token), expires: new Date(now + RESET_MINUTES * 60_000) });
  return token;
}

// a password from before anybody confirmed the address may be a stranger's, and so may the access tokens they left behind (lib/first-link.ts)
const revokesAnyway = (u: { passwordHash: string | null; emailVerified: Date | null }) => !!u.passwordHash && !u.emailVerified;

/** The account whose password this link can set, or null, and whether its access tokens are revoked without being asked for. Mail scanners open links too, so looking does not use it up. */
export async function resetFor(token: string): Promise<{ id: string; email: string; revokesAnyway: boolean } | null> {
  const [link] = await db.select().from(links).where(live(token)).limit(1);
  const whose = link && readName(link.identifier);
  if (!whose) return null;
  const [u] = await db.select({ id: users.id, passwordHash: users.passwordHash, emailVerified: users.emailVerified }).from(users).where(account(whose)).limit(1);
  return u ? { id: u.id, email: whose.email, revokesAnyway: revokesAnyway(u) } : null;
}

/** Uses the link up: sets the password, ends every sign-in made before and, when `revoke` says so, revokes the access tokens. The account's address, or null when the link no longer counts. */
export async function resetPassword(token: string, password: string, revoke: boolean): Promise<string | null> {
  if (!(await resetFor(token))) return null;
  const passwordHash = await hashUserPassword(password);
  return withTransaction(async (tx) => {
    const [link] = await tx.select().from(links).where(live(token)).limit(1);
    const whose = link && readName(link.identifier);
    if (!whose) return null;
    // of two at once the second waits here, and then finds the version gone up
    const [u] = await tx.select({ id: users.id, passwordHash: users.passwordHash, emailVerified: users.emailVerified }).from(users).where(account(whose)).for("update");
    if (!u) return null;
    await replacePassword(tx, u.id, passwordHash, { mailbox: true, tokens: revoke || revokesAnyway(u) });
    await tx.delete(links).where(eq(links.identifier, link.identifier));
    return whose.email;
  });
}
