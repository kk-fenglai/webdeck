// The one place a password that lets someone in is tried: so many wrong ones from one network, then a wait. Counted in the
// database, since every server process has to know of the others' tries.
import { and, eq, gt, lt, lte, or, sql } from "drizzle-orm";
import { normalizeEmail } from "@/lib/account";
import { clientIp } from "@/lib/client-ip";
import { keyedHash } from "@/lib/crypto";
import { db } from "@/lib/db";
import { rateLimits } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";

const WINDOW_MS = 15 * 60_000;
/** Wrong ones in a window. A link's readers share an office more often than an account's owner does. */
const MOST = { account: 10, link: 20 };

/** What a password opens, and where the try comes from: an account by its address, whether there is one or not, or a link by its slug. */
export type Door = { door: keyof typeof MOST; id: string; headers: Headers };
/** An account's door. A new password raises the version, so the wrong tries before it no longer count, on any network. */
export const accountDoor = (email: string | null | undefined, version: number | null | undefined, headers: Headers): Door => ({ door: "account", id: `${normalizeEmail(email ?? "")} ${version ?? 0}`, headers });
export type Tried = "right" | "wrong" | { wait: number };

/** An IPv6 network hands out addresses by the billion, so the network is what counts there: the first half. */
function network(ip: string | null): string {
  if (!ip?.includes(":")) return ip ?? "unknown";
  const v4 = /^::ffff:([\d.]+)$/i.exec(ip)?.[1];
  if (v4) return v4;
  const [head, tail] = ip.split("%")[0].split("::").map((s) => s.split(":").filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":");
}
const keyOf = ({ door, id, headers }: Door) => keyedHash(JSON.stringify([door, id, network(clientIp(headers))]));
const minutesLeft = (start: Date, now: Date) => Math.max(1, Math.ceil((start.getTime() + WINDOW_MS - now.getTime()) / 60_000));
/** The count is a guard, not the lock: when it cannot be read or written, the password alone decides. */
const uncounted = (e: unknown) => { logFailure("password tries", e); return null; };

/** Counts a try before it is made, so that many at once cannot all be made. The start of its window, or how long to wait. */
async function take(key: string, most: number): Promise<{ start: Date } | { wait: number }> {
  const now = new Date(), over = lte(rateLimits.windowStart, new Date(now.getTime() - WINDOW_MS));
  const [taken] = await db.insert(rateLimits).values({ key, windowStart: now, count: 1 }).onConflictDoUpdate({
    target: rateLimits.key,
    set: {
      windowStart: sql`case when ${over} then excluded.window_start else ${rateLimits.windowStart} end`,
      count: sql`case when ${over} then 1 else ${rateLimits.count} + 1 end`,
    },
    setWhere: or(over, lt(rateLimits.count, most)),
  }).returning();
  if (!taken) {
    const [full] = await db.select().from(rateLimits).where(eq(rateLimits.key, key));
    return { wait: full ? minutesLeft(full.windowStart, now) : 1 };
  }
  if (taken.count === 1) await db.delete(rateLimits).where(over);
  return { start: taken.windowStart };
}

/** Tries a password with `right`. While someone has to wait, it is not even asked: whether it was the right one stays unsaid. */
export async function tryPassword(at: Door, right: () => Promise<boolean>): Promise<Tried> {
  const key = await keyOf(at), taken = await take(key, MOST[at.door]).catch(uncounted);
  if (taken && "wait" in taken) return taken;
  if (!(await right())) return "wrong";
  // only this try is given back: the wrong ones before it still count
  if (taken) await db.update(rateLimits).set({ count: sql`${rateLimits.count} - 1` }).where(and(eq(rateLimits.key, key), eq(rateLimits.windowStart, taken.start), gt(rateLimits.count, 0))).catch(uncounted);
  return "right";
}

/** How many minutes someone still has to wait here, or null. */
export async function waitFor(at: Door): Promise<number | null> {
  const now = new Date();
  const [full] = await db.select().from(rateLimits).where(and(eq(rateLimits.key, await keyOf(at)), sql`${rateLimits.count} >= ${MOST[at.door]}`, gt(rateLimits.windowStart, new Date(now.getTime() - WINDOW_MS)))).catch(uncounted) ?? [];
  return full ? minutesLeft(full.windowStart, now) : null;
}

/** Counts a request for a password reset mail, whether the address has an account or not. How many minutes to wait, or null. */
export async function countResetMail(email: string, headers: Headers): Promise<number | null> {
  for (const [who, most] of [[["reset from", network(clientIp(headers))], 10], [["reset to", email], 3]] as const) {
    const taken = await take(await keyedHash(JSON.stringify(who)), most);
    if ("wait" in taken) return taken.wait;
  }
  return null;
}

/** How often each step of connecting an AI app may be taken in a window (lib/connect). `unknown`: secrets nobody has, from one network; `files`: requests that send files of one batch. */
const CONNECT = { ask: 60, allow: 20, token: 30, unknown: 100, files: 30 };

/** Counts a step of connecting an AI app, by who takes it. How many minutes to wait, or null. */
export async function countConnect(step: keyof typeof CONNECT, who: string | Headers): Promise<number | null> {
  const taken = await take(await keyedHash(JSON.stringify(["connect", step, typeof who === "string" ? who : network(clientIp(who))])), CONNECT[step]);
  return "wait" in taken ? taken.wait : null;
}

/** For someone who just made the account with this address: what they tried before was no password of it. */
export const forgetTries = async (at: Door): Promise<void> => { await db.delete(rateLimits).where(eq(rateLimits.key, await keyOf(at))).catch(uncounted); };
