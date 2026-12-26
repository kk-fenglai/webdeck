// An invitation into a company: how long it lasts, and the one answer to whether someone can use it.
import { and, eq } from "drizzle-orm";
import { normalizeEmail } from "@/lib/account";
import type { Db, Tx } from "@/lib/db";
import { invites, members, orgs } from "@/lib/db/schema";
import { logFailure, withCode } from "@/lib/errors";
import { token } from "@/lib/ids";
import { appUrl } from "@/lib/urls";

const DAY = 24 * 60 * 60_000;
export const INVITE_DAYS = 7;
/** For one without an end of its own: the code before `expires_at` made it after the column was there. */
const UNDATED_DAYS = 14;

export type Invite = typeof invites.$inferSelect;
export type InviteState = "ok" | "member" | "unknown" | "used" | "expired" | "other-email";
/** What a link leads to. Only an unknown one has no invitation and no company. */
export type FoundInvite = { state: "unknown"; inv?: undefined; org?: undefined } | { state: Exclude<InviteState, "unknown">; inv: Invite; org: typeof orgs.$inferSelect };

/** What makes an invitation a new one, the first time and each time it is sent again: a link of its own, seven days, and only the invited address. */
export const freshInvite = (now: Date) => ({ token: token(), expiresAt: new Date(now.getTime() + INVITE_DAYS * DAY), anyEmail: null });

export const inviteEnds = (inv: Pick<Invite, "expiresAt" | "createdAt">) => inv.expiresAt ?? new Date(inv.createdAt.getTime() + UNDATED_DAYS * DAY);
export const inviteLink = (token: string) => appUrl(`/onboarding?invite=${encodeURIComponent(token)}`);

/** Whether this person can use the invitation, and if not, why. A member of its company has no use for it, whatever became of it. */
export function checkInvite(inv: Invite, person: { email: string | null; member: boolean }, now: Date): Exclude<InviteState, "unknown"> {
  if (person.member) return "member";
  if (inv.acceptedAt) return "used";
  if (now >= inviteEnds(inv)) return "expired";
  return inv.anyEmail || normalizeEmail(inv.email) === normalizeEmail(person.email ?? "") ? "ok" : "other-email";
}

/**
 * The invitation of a link, with its company, and what it is to this person; a refusal is logged. With `lock`, inside a
 * transaction, it stays as it was read until that ends.
 */
export async function findInvite(on: Db | Tx, token: string, user: { id: string; email: string | null }, lock = false): Promise<FoundInvite> {
  const query = on.select({ inv: invites, org: orgs }).from(invites).innerJoin(orgs, eq(orgs.id, invites.orgId)).where(eq(invites.token, token));
  const [found] = await (lock ? query.for("update", { of: invites }) : query);
  const [member] = found ? await on.select({ id: members.id }).from(members).where(and(eq(members.orgId, found.org.id), eq(members.userId, user.id))).limit(1) : [];
  const result: FoundInvite = found ? { ...found, state: checkInvite(found.inv, { email: user.email, member: !!member }, new Date()) } : { state: "unknown" };
  if (result.state !== "ok" && result.state !== "member") logFailure("invite refused", withCode(new Error("not accepted"), result.state));
  return result;
}

/** An address as someone else may see it: enough to know one's own by. */
export const maskEmail = (email: string) => email.replace(/^(.?)[^@]*/u, "$1***");
