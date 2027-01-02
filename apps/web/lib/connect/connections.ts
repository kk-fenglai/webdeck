// The AI apps people let in by signing in: making a connection, its tokens, and who a token speaks for. Whether one still counts is
// asked of the database on every use (`counts`), so nothing that ends an account's access has to remember to end these.
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, exists, gt, inArray, lt, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { activeUser, isUserActiveForShare } from "@/lib/account-status";
import { db, withTransaction, type Tx } from "@/lib/db";
import { connections, connectionSecrets as secrets, members, orgs, users } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";
import type { Membership } from "@/lib/tenant";
import { countConnect } from "@/lib/password-tries";
import type { Client } from "./clients";
import { resource, type Asked } from "./request";

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
const LIVES = { code: MINUTE, access: 60 * MINUTE, refresh: 60 * DAY };
type Kind = keyof typeof LIVES;
/** How long a refresh token that was used is taken once more: the answer with the next one may not have arrived. */
const AGAIN_MS = MINUTE;
/** How long a used code or refresh token is remembered, to notice when somebody comes with it. */
const REMEMBERED_MS = 7 * DAY;
/** A connection's use is written down at most this often, unless another of the same person was used in between. */
const USED_EVERY_MS = 5 * MINUTE;

const PREFIX = { code: "ac_", access: "at_", refresh: "rt_" };
const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** Makes a secret of the connection. It is returned here and nowhere else; the database gets its hash. */
async function issue(tx: Tx, connectionId: string, kind: Kind, more: { redirectUri?: string; challenge?: string } = {}): Promise<string> {
  const secret = PREFIX[kind] + randomBytes(32).toString("base64url");
  await tx.insert(secrets).values({ hash: hashOf(secret), connectionId, kind, expiresAt: new Date(Date.now() + LIVES[kind]), ...more });
  return secret;
}

/** Whether a connection still counts, in a query that joins its member and user: made under the password of today, for the address of today, and not suspended. */
const counts = () => and(eq(connections.sessionVersion, sql`coalesce(${users.sessionVersion}, 0)`), eq(connections.resource, resource()), activeUser);

/** Lets an app in as this member, and returns the code it gets its tokens with (or null if the account was suspended). */
export async function connect(m: Membership, sessionVersion: number | null, client: Client, asked: Asked): Promise<string | null> {
  const code = await withTransaction(async (tx) => {
    if (!(await isUserActiveForShare(tx, m.user.id))) return null;
    const [made] = await tx.insert(connections).values({ memberId: m.member.id, sessionVersion: sessionVersion ?? 0, clientId: client.id, app: client.app, resource: resource() }).returning();
    return issue(tx, made.id, "code", { redirectUri: client.redirectUri, challenge: asked.code_challenge });
  });
  if (!code) return null;
  await sweep();
  return code;
}

export type Tokens = { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string };
/** Why no tokens were given, as OAuth names it; `wait` is in minutes. */
export type NoTokens = { error: "invalid_request" | "invalid_grant" | "invalid_target" | "unsupported_grant_type" } | { wait: number };

/** Takes a code or a refresh token, once, and gives the next pair. */
export async function exchange(form: (name: string) => string | undefined, headers: Headers): Promise<Tokens | NoTokens> {
  const grant = form("grant_type"), kind = grant === "authorization_code" ? "code" : grant === "refresh_token" ? "refresh" : null;
  if (!kind) return { error: "unsupported_grant_type" };
  const secret = form(kind === "code" ? "code" : "refresh_token"), clientId = form("client_id");
  if (!secret || !clientId) return { error: "invalid_request" };
  // the code or token stands for the address it was asked for; naming it again is allowed, naming another is not
  const target = form("resource");
  if (target !== undefined && target !== resource()) return { error: "invalid_target" };

  const [known] = await db.select({ id: secrets.connectionId }).from(secrets).where(and(eq(secrets.hash, hashOf(secret)), eq(secrets.kind, kind))).limit(1);
  const wait = await countConnect(known ? "token" : "unknown", known ? known.id : headers);
  if (wait) return { wait };
  if (!known) return { error: "invalid_grant" };

  const given = await withTransaction((tx) => redeem(tx, known.id, kind, hashOf(secret), clientId, form));
  await sweep();
  return given ?? { error: "invalid_grant" };
}

async function redeem(tx: Tx, connectionId: string, kind: "code" | "refresh", hash: string, clientId: string, form: (name: string) => string | undefined): Promise<Tokens | null> {
  // of two at once the second waits here, and then finds the secret used, or the connection gone
  await tx.select({ id: connections.id }).from(connections).where(eq(connections.id, connectionId)).for("update");
  const [found] = await tx.select().from(secrets).where(and(eq(secrets.hash, hash), eq(secrets.kind, kind)));
  if (!found) return null;
  const now = Date.now();
  if (found.usedAt && !(kind === "refresh" && now - found.usedAt.getTime() <= AGAIN_MS)) {
    // someone else has it too, and nobody can say which of the two is the app
    await tx.delete(connections).where(eq(connections.id, found.connectionId));
    return null;
  }
  if (found.expiresAt.getTime() <= now) return null;
  const [live] = await tx.select({ id: connections.id }).from(connections)
    .innerJoin(members, eq(members.id, connections.memberId)).innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(connections.id, found.connectionId), eq(connections.clientId, clientId), counts()));
  if (!live) return null;
  if (kind === "code") {
    const verifier = form("code_verifier") ?? "";
    if (form("redirect_uri") !== found.redirectUri || !/^[\w.~-]{43,128}$/.test(verifier)) return null;
    if (createHash("sha256").update(verifier).digest("base64url") !== found.challenge) return null;
  }
  if (!found.usedAt) await tx.update(secrets).set({ usedAt: new Date(now), expiresAt: new Date(now + REMEMBERED_MS) }).where(eq(secrets.hash, hash));
  return { access_token: await issue(tx, live.id, "access"), token_type: "Bearer", expires_in: LIVES.access / 1000, refresh_token: await issue(tx, live.id, "refresh") };
}

/** The member who made a connection, in the space they chose, and what their app is called. Null once the connection has ended. */
export async function memberOfConnection(id: string): Promise<{ m: Membership; app: string } | null> {
  const [row] = await db.select({ app: connections.app, user: users, member: members, org: orgs }).from(connections)
    .innerJoin(members, eq(members.id, connections.memberId)).innerJoin(users, eq(users.id, members.userId)).innerJoin(orgs, eq(orgs.id, members.orgId))
    .where(and(eq(connections.id, id), counts())).limit(1);
  return row ? { m: { user: { id: row.user.id, email: row.user.email!, name: row.user.name }, org: row.org, member: row.member }, app: row.app } : null;
}

/** The member an access token speaks for, in the space they chose. Null for anything else, and once the connection has ended. */
export async function membershipForConnection(authorization: string | null): Promise<(Membership & { connectionId: string }) | null> {
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token?.startsWith(PREFIX.access)) return null;
  const other = alias(connections, "other"), theirs = alias(members, "theirs");
  const overtaken = exists(db.select({ id: other.id }).from(other).innerJoin(theirs, eq(theirs.id, other.memberId)).where(and(eq(theirs.userId, users.id), gt(other.lastUsedAt, connections.lastUsedAt))));
  const [row] = await db.select({ connection: connections, user: users, member: members, org: orgs, overtaken: sql<boolean>`${overtaken}` }).from(secrets)
    .innerJoin(connections, eq(connections.id, secrets.connectionId)).innerJoin(members, eq(members.id, connections.memberId))
    .innerJoin(users, eq(users.id, members.userId)).innerJoin(orgs, eq(orgs.id, members.orgId))
    .where(and(eq(secrets.hash, hashOf(token)), eq(secrets.kind, "access"), gt(secrets.expiresAt, new Date()), counts())).limit(1);
  if (!row) return null;
  const now = new Date(), used = row.connection.lastUsedAt;
  if (!used || row.overtaken || now.getTime() - used.getTime() > USED_EVERY_MS) await db.update(connections).set({ lastUsedAt: now }).where(eq(connections.id, row.connection.id));
  return { user: { id: row.user.id, email: row.user.email!, name: row.user.name }, org: row.org, member: row.member, connectionId: row.connection.id };
}

/** The apps this person has let in, in every space, newest first. One that never got its tokens is not in. */
export const liveConnections = (userId: string) => db.select({ id: connections.id, app: connections.app, createdAt: connections.createdAt, lastUsedAt: connections.lastUsedAt, space: orgs.name }).from(connections)
  .innerJoin(members, eq(members.id, connections.memberId)).innerJoin(users, eq(users.id, members.userId)).innerJoin(orgs, eq(orgs.id, members.orgId))
  .where(and(eq(users.id, userId), counts(), exists(db.select({ hash: secrets.hash }).from(secrets).where(and(eq(secrets.connectionId, connections.id), eq(secrets.kind, "refresh"), gt(secrets.expiresAt, new Date()))))))
  .orderBy(desc(connections.createdAt));

/** Of several connections, the one that was used last. Null when that says nothing: there is one only, none was used, or two were at the same moment. */
export function latestUsed(all: { id: string; lastUsedAt: Date | null }[]): string | null {
  const [first, second] = all.toSorted((a, b) => (b.lastUsedAt?.getTime() ?? 0) - (a.lastUsedAt?.getTime() ?? 0));
  return second && first.lastUsedAt && first.lastUsedAt.getTime() !== second.lastUsedAt?.getTime() ? first.id : null;
}

/** Ends one of this person's own connections, in whichever space. Pages made with it stay. */
export async function disconnect(userId: string, id: string): Promise<void> {
  await db.delete(connections).where(and(eq(connections.id, id), inArray(connections.memberId, db.select({ id: members.id }).from(members).where(eq(members.userId, userId)))));
}

/** The app signs itself out, with either of its tokens. */
export async function signOutApp(token: string): Promise<void> {
  await db.delete(connections).where(inArray(connections.id, db.select({ id: secrets.connectionId }).from(secrets).where(and(eq(secrets.hash, hashOf(token)), inArray(secrets.kind, ["access", "refresh"])))));
}

/**
 * Deletes what has run out: secrets, and connections that have none left. Runs whenever someone connects or an app renews its
 * tokens, so there is no job to keep alive. Nothing depends on it: what has run out does not count whether it is there or not.
 */
async function sweep(): Promise<void> {
  try {
    await db.delete(secrets).where(lt(secrets.expiresAt, new Date()));
    await db.delete(connections).where(notExists(db.select({ hash: secrets.hash }).from(secrets).where(eq(secrets.connectionId, connections.id))));
  } catch (e) {
    logFailure("connections sweep", e);
  }
}
