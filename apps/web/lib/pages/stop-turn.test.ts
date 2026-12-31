// Stopping an AI turn: aborts the upstream signal (same-instance and cross-instance), saves no half-finished version,
// resolves save races atomically, and refuses to stop another user's turn.
import { closed, migrated } from "../db/test-db";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { deckMessages, deckVersions, decks, members, orgs, users } from "../db/schema";
import { lockHeld, releaseLock, stopLock, takeLock } from "./lock";
import { watchTurnStop } from "./turn-stop";
import { createPageVersion } from "../publish";
import { saveReply, saveTurn } from "../slides/store";

let orgId: string;
let u1: string;
let u2: string;

before(async () => {
  await migrated();
  [u1] = (await db.insert(users).values({ email: "stop1@example.com", name: "Alice" }).returning()).map((r) => r.id);
  [u2] = (await db.insert(users).values({ email: "stop2@example.com", name: "Bob" }).returning()).map((r) => r.id);
  [orgId] = (await db.insert(orgs).values({ name: "StopCo", slug: "stopco" }).returning()).map((r) => r.id);
  await db.insert(members).values([
    { orgId, userId: u1, role: "admin" },
    { orgId, userId: u2, role: "rep" },
  ]);
});

after(closed);

async function makeDeck(kind: "page" | "slides") {
  const [deck] = await db.insert(decks).values({
    orgId,
    ownerId: u1,
    title: kind === "page" ? "Landing" : "Q3 Deck",
    kind,
    markdown: kind === "slides" ? "# Cover\n" : "",
  }).returning();
  return deck;
}

test("same-instance stopLock immediately aborts the turn's signal, clears the lock, and removes the unanswered message", async () => {
  const deck = await makeDeck("page");
  const token = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token instanceof Date);
  await db.insert(deckMessages).values({ deckId: deck.id, userId: u1, role: "user", content: "Make a hero page", attachments: ["f1"] });

  const stop = watchTurnStop({ deckId: deck.id, userId: u1, token, pollMs: 60_000 });
  assert.equal(stop.signal.aborted, false);

  const res = await stopLock(deck.id, u1);
  stop.dispose();

  assert.equal(res.status, "stopped");
  assert.equal(stop.signal.aborted, true, "same-instance stop must abort the signal immediately");
  assert.deepEqual(res.message, { content: "Make a hero page", attachments: ["f1"], slideIndex: null });
  assert.equal(await lockHeld(deck.id, u1, token), false);

  const msgs = await db.select().from(deckMessages).where(eq(deckMessages.deckId, deck.id));
  assert.equal(msgs.length, 0);
  // Lock is free: next turn can acquire immediately
  const next = await takeLock(deck.id, u1, { renew: false });
  assert.ok(next instanceof Date);
  await releaseLock(deck.id, u1, next);
});

test("cross-instance stop: another instance clearing the DB lock aborts the watcher's signal", async () => {
  const deck = await makeDeck("slides");
  const token = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token instanceof Date);

  const stop = watchTurnStop({ deckId: deck.id, userId: u1, token, pollMs: 20 });
  // Simulate another server instance clearing the lock directly in Postgres (no in-memory registry hit)
  await db.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, deck.id));

  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("watcher did not abort")), 1000);
    if (stop.signal.aborted) { clearTimeout(t); resolve(); return; }
    stop.signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
  });
  stop.dispose();
  assert.equal(stop.signal.aborted, true);
});

test("another user cannot stop someone else's running turn", async () => {
  const deck = await makeDeck("page");
  const token = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token instanceof Date);
  const stop = watchTurnStop({ deckId: deck.id, userId: u1, token, pollMs: 60_000 });

  const res = await stopLock(deck.id, u2);
  assert.equal(res.status, "forbidden");
  assert.equal(stop.signal.aborted, false, "someone else's stop must not abort the turn");
  assert.equal(await lockHeld(deck.id, u1, token), true);

  stop.dispose();
  await releaseLock(deck.id, u1, token);
});

test("save race (page): if stop wins before save commits, nothing is saved and no charge happens", async () => {
  const deck = await makeDeck("page");
  const token = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token instanceof Date);
  await stopLock(deck.id, u1);

  let charged = false;
  await assert.rejects(
    () => createPageVersion(
      deck,
      "<!DOCTYPE html><html><head><title>New</title></head><body>Hi</body></html>",
      u1,
      "Make page",
      null,
      { text: "Done", notices: [] },
      "en",
      async () => { charged = true; },
      { userId: u1, token },
    ),
    /turn aborted/,
  );

  assert.equal(charged, false);
  const versions = await db.select().from(deckVersions).where(eq(deckVersions.deckId, deck.id));
  assert.equal(versions.length, 0);
  const msgs = await db.select().from(deckMessages).where(eq(deckMessages.deckId, deck.id));
  assert.equal(msgs.length, 0);
});

test("save race (page): if save commits first, lock is cleared atomically and stopLock reports already_free with the new version", async () => {
  const deck = await makeDeck("page");
  const token = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token instanceof Date);
  await db.insert(deckMessages).values({ deckId: deck.id, userId: u1, role: "user", content: "Make page", attachments: [] });

  const saved = await createPageVersion(
    deck,
    "<!DOCTYPE html><html><head><title>New</title></head><body>Hi</body></html>",
    u1,
    "Make page",
    null,
    { text: "Done", notices: [] },
    "en",
    undefined,
    { userId: u1, token },
  );

  const res = await stopLock(deck.id, u1);
  assert.equal(res.status, "already_free");
  assert.equal(res.versionId, saved.versionId);
  const msgs = await db.select().from(deckMessages).where(eq(deckMessages.deckId, deck.id));
  assert.equal(msgs.length, 2, "user message and assistant reply both stay");
});

test("save race (slides): if stop wins before saveTurn or saveReply, nothing is saved; releasing Turn 1 never releases Turn 2", async () => {
  const deck = await makeDeck("slides");
  const [org] = await db.select().from(orgs).where(eq(orgs.id, orgId));
  const token1 = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token1 instanceof Date);
  await stopLock(deck.id, u1);

  // Immediately start Turn 2
  const token2 = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token2 instanceof Date);
  assert.notEqual(token2.getTime(), token1.getTime());

  let charged = false;
  await assert.rejects(
    () => saveTurn({
      deck, org, userId: u1, instruction: "Update", slideIndex: null,
      slides: ["# Updated\n"], values: [], charts: [], reply: "Done",
      lang: "en", noticeLang: "en", rejected: [], userText: "Update",
      pay: async () => { charged = true; },
      lockToken: token1,
    }),
    /turn aborted/,
  );
  assert.equal(charged, false);

  await assert.rejects(
    () => saveReply({ deckId: deck.id, slideIndex: null, reply: "Question?", userId: u1, lockToken: token1 }),
    /turn aborted/,
  );

  // Turn 1's finally releases with token1 -> Turn 2's lock MUST still be held
  await releaseLock(deck.id, u1, token1);
  assert.equal(await lockHeld(deck.id, u1, token2), true);
  await releaseLock(deck.id, u1, token2);
});
