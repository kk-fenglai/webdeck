// What one person may use in a day or an hour, on the website and through the connector together, whichever key or space
// they come with. Counted in the database: every server process shares the counts and a restart keeps them.
import { lt, or, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { accountUsage, decks } from "@/lib/db/schema";
import { UserError } from "@/lib/errors";
import { msg } from "@/lib/i18n/errors";
import { markAutoNamed } from "@/lib/project-name";

export const NEW_PAGES_PER_DAY = 20;
/** Pages someone may have Allpage's model write through the connector in an hour. */
export const GENERATIONS_PER_HOUR = 20;
/** Payment pages someone may open in an hour. */
const PAYMENT_PAGES_PER_HOUR = 20;

const HOUR_MS = 60 * 60_000;
const LIMITS = {
  page: { most: NEW_PAGES_PER_DAY, windowMs: 24 * HOUR_MS, full: msg("limit.pages") },
  generation: { most: GENERATIONS_PER_HOUR, windowMs: HOUR_MS, full: msg("limit.generations") },
  topup: { most: PAYMENT_PAGES_PER_HOUR, windowMs: HOUR_MS, full: msg("limit.topups") },
};
export type Limited = keyof typeof LIMITS;

/** Counts one use, in the transaction that does the thing: when that fails nothing was used. Days and hours are those of UTC. */
export async function countUse(tx: Tx, userId: string, kind: Limited, now = Date.now()): Promise<void> {
  const { most, windowMs, full } = LIMITS[kind];
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const over = lt(accountUsage.windowStart, windowStart);
  const [counted] = await tx.insert(accountUsage).values({ userId, kind, windowStart, count: 1 }).onConflictDoUpdate({
    target: [accountUsage.userId, accountUsage.kind],
    set: {
      windowStart: sql`greatest(${accountUsage.windowStart}, excluded.window_start)`,
      count: sql`case when ${over} then 1 else ${accountUsage.count} + 1 end`,
    },
    setWhere: or(over, lt(accountUsage.count, most)),
  }).returning({ count: accountUsage.count });
  if (!counted) throw new UserError(full);
}

/** The one way to make a project, so that none is made uncounted. A deleted one still counts. `auto`: nobody chose the title. */
export async function addDeck(tx: Tx, values: typeof decks.$inferInsert, { auto = false } = {}) {
  await countUse(tx, values.ownerId, "page");
  const [deck] = await tx.insert(decks).values(values).returning();
  if (auto) await markAutoNamed(tx, deck);
  return deck;
}
