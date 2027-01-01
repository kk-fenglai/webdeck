// Per-user open and edit timestamps for project list ordering ("My projects" and "Shared with me").
// Recording runs outside save transactions and swallows errors so a tracking failure never blocks opening or saving.
import { db } from "@/lib/db";
import { deckActivity } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";

export async function recordOpen(userId: string, deckId: string, at = new Date()): Promise<void> {
  try {
    await db.insert(deckActivity).values({ userId, deckId, lastOpenedAt: at })
      .onConflictDoUpdate({ target: [deckActivity.userId, deckActivity.deckId], set: { lastOpenedAt: at } });
  } catch (e) {
    logFailure("record project open", e);
  }
}

export async function recordEdit(userId: string, deckId: string, at = new Date()): Promise<void> {
  try {
    await db.insert(deckActivity).values({ userId, deckId, lastEditedAt: at })
      .onConflictDoUpdate({ target: [deckActivity.userId, deckActivity.deckId], set: { lastEditedAt: at } });
  } catch (e) {
    logFailure("record project edit", e);
  }
}
