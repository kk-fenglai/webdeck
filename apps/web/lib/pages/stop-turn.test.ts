// Stopping an AI turn: aborts the upstream signal (same-instance and cross-instance), saves no half-finished version,
// resolves save races atomically, and refuses to stop another user's turn.
import { closed, migrated } from "../db/test-db";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { balances, deckMessages, deckVersions, decks, ledger, members, orgs, users } from "../db/schema";
import { LOCK_TTL_MS, lockHeld, releaseLock, stopLock, takeLock } from "./lock";
import { abortLocalTurns, watchTurnStop } from "./turn-stop";
import { createPageVersion } from "../publish";
import { chargeTurn } from "../charging";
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
  await db.insert(balances).values({ userId: u1, micros: 5_000_000 });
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

  const res = await stopLock(deck.id, u1, token);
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

  const res = await stopLock(deck.id, u2, token);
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
  await stopLock(deck.id, u1, token);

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

  const res = await stopLock(deck.id, u1, token);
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
  await stopLock(deck.id, u1, token1);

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

test("late stopLock from Turn 1 (with token1) does NOT abort Turn 2, clear Turn 2's lock, or delete Turn 2's message", async () => {
  const deck = await makeDeck("page");
  const token1 = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token1);
  await releaseLock(deck.id, u1, token1);

  const token2 = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token2);
  await db.insert(deckMessages).values({ deckId: deck.id, userId: u1, role: "user", content: "Turn 2 prompt", attachments: [] });
  const watch2 = watchTurnStop({ deckId: deck.id, userId: u1, token: token2, pollMs: 60_000 });

  const lateStop = await stopLock(deck.id, u1, token1);
  watch2.dispose();

  assert.equal(lateStop.status, "already_free");
  assert.equal(watch2.signal.aborted, false, "Turn 2 must NOT be aborted by Turn 1's late stop");
  assert.equal(await lockHeld(deck.id, u1, token2), true, "Turn 2's lock must stay held");
  const msgs = await db.select().from(deckMessages).where(eq(deckMessages.deckId, deck.id));
  assert.equal(msgs.length, 1, "Turn 2's user message must NOT be deleted");
  assert.equal(msgs[0].content, "Turn 2 prompt");
  await releaseLock(deck.id, u1, token2);
});

test("expired lock (> 5 min TTL): stopLock with matching token still stops the turn, aborts local watcher, and blocks saving", async () => {
  const deck = await makeDeck("page");
  const t0 = new Date("2026-12-31T10:00:00.000Z");
  const token = await takeLock(deck.id, u1, { renew: false, now: t0 });
  assert.ok(token);
  await db.insert(deckMessages).values({ deckId: deck.id, userId: u1, role: "user", content: "Long turn", attachments: [] });
  const watch = watchTurnStop({ deckId: deck.id, userId: u1, token, pollMs: 60_000 });

  const tExpired = new Date(t0.getTime() + LOCK_TTL_MS + 1_000);
  const stopRes = await stopLock(deck.id, u1, token, { now: tExpired });
  watch.dispose();

  assert.equal(stopRes.status, "stopped", "stopLock must still stop own turn after 5 min TTL");
  assert.equal(watch.signal.aborted, true, "local watcher must be aborted");
  assert.equal(stopRes.message?.content, "Long turn");

  await assert.rejects(
    () => createPageVersion(
      deck,
      "<!DOCTYPE html><html><head><title>Expired</title></head><body>Saved!</body></html>",
      u1, "Long turn", null, { text: "Done", notices: [] }, "en", undefined, { userId: u1, token },
    ),
    /turn aborted/,
  );
});

test("expired lock taken by another user: old turn cannot save or charge, and old turn's stop is forbidden", async () => {
  const deck = await makeDeck("page");
  const t0 = new Date("2026-12-31T10:00:00.000Z");
  const token1 = await takeLock(deck.id, u1, { renew: false, now: t0 });
  assert.ok(token1);

  const tExpired = new Date(t0.getTime() + LOCK_TTL_MS + 1_000);
  const token2 = await takeLock(deck.id, u2, { renew: false, now: tExpired });
  assert.ok(token2);

  const stopRes = await stopLock(deck.id, u1, token1, { now: tExpired });
  assert.equal(stopRes.status, "forbidden");
  assert.equal(await lockHeld(deck.id, u2, token2), true);

  let charged = false;
  await assert.rejects(
    () => createPageVersion(
      deck,
      "<!DOCTYPE html><html><head><title>Stale</title></head><body>Stale</body></html>",
      u1, "Old turn", null, { text: "Done", notices: [] }, "en",
      async () => { charged = true; },
      { userId: u1, token: token1 },
    ),
    /turn aborted/,
  );
  assert.equal(charged, false);
  await releaseLock(deck.id, u2, token2);
});

test("billing (BILLING_ENABLED=1): 0 ledger rows when TurnAborted rolls back, 1 ledger row when save commits", async () => {
  const prev = process.env.BILLING_ENABLED;
  process.env.BILLING_ENABLED = "1";
  try {
    const deckA = await makeDeck("page");
    const tokenA = await takeLock(deckA.id, u1, { renew: false });
    assert.ok(tokenA);
    const [mA] = await db.insert(deckMessages).values({ deckId: deckA.id, userId: u1, role: "user", content: "Stop me", attachments: [] }).returning();
    await stopLock(deckA.id, u1, tokenA);

    await assert.rejects(
      () => createPageVersion(
        deckA,
        "<!DOCTYPE html><html><head><title>A</title></head><body>A</body></html>",
        u1, "Stop me", null, { text: "Done", notices: [] }, "en",
        (tx) => chargeTurn(tx, { userId: u1, turnId: mA.id, kind: "page", cost: { text: 100_000, pictures: 0 }, work: { files: 0, read: 0, wrote: 10 } }),
        { userId: u1, token: tokenA },
      ),
      /turn aborted/,
    );
    assert.equal((await db.select().from(ledger).where(eq(ledger.ref, mA.id))).length, 0);

    const deckB = await makeDeck("page");
    const tokenB = await takeLock(deckB.id, u1, { renew: false });
    assert.ok(tokenB);
    const [mB] = await db.insert(deckMessages).values({ deckId: deckB.id, userId: u1, role: "user", content: "Keep me", attachments: [] }).returning();
    await createPageVersion(
      deckB,
      "<!DOCTYPE html><html><head><title>B</title></head><body>B</body></html>",
      u1, "Keep me", null, { text: "Done", notices: [] }, "en",
      (tx) => chargeTurn(tx, { userId: u1, turnId: mB.id, kind: "page", cost: { text: 100_000, pictures: 0 }, work: { files: 0, read: 0, wrote: 10 } }),
      { userId: u1, token: tokenB },
    );
    assert.equal((await db.select().from(ledger).where(eq(ledger.ref, mB.id))).length, 1);
  } finally {
    if (prev === undefined) delete process.env.BILLING_ENABLED;
    else process.env.BILLING_ENABLED = prev;
  }
});

// --- Mutation-coverage tests for all 8 guards listed in review-162.md ---

test("mutation guards: lockHeld and createPageVersion reject same user with mismatched token", async () => {
  const deck = await makeDeck("page");
  const token = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token);
  const wrongToken = new Date(token.getTime() - 10_000);

  // Guard: lockHeld lockedUntil comparison
  assert.equal(await lockHeld(deck.id, u1, token), true);
  assert.equal(await lockHeld(deck.id, u1, wrongToken), false);

  // Guard: createPageVersion lockedUntil comparison (same userId, different token)
  await assert.rejects(
    () => createPageVersion(
      deck,
      "<!DOCTYPE html><html><head><title>X</title></head><body>X</body></html>",
      u1, "Wrong token", null, { text: "Done", notices: [] }, "en", undefined, { userId: u1, token: wrongToken },
    ),
    /turn aborted/,
  );
  await releaseLock(deck.id, u1, token);
});

test("mutation guards: createPageVersion, saveTurn, and saveReply reject wrong userId even with identical lockedUntil timestamp", async () => {
  const exactToken = new Date(Date.now() + LOCK_TTL_MS);

  // Page: locked by u2 with exactToken, u1 tries createPageVersion with exactToken
  const pageDeck = await makeDeck("page");
  await db.update(decks).set({ lockedBy: u2, lockedUntil: exactToken }).where(eq(decks.id, pageDeck.id));
  await assert.rejects(
    () => createPageVersion(
      pageDeck,
      "<!DOCTYPE html><html><head><title>X</title></head><body>X</body></html>",
      u1, "Wrong user", null, { text: "Done", notices: [] }, "en", undefined, { userId: u1, token: exactToken },
    ),
    /turn aborted/,
  );

  // Slides: locked by u2 with exactToken, u1 tries saveTurn and saveReply with exactToken
  const slidesDeck = await makeDeck("slides");
  const [org] = await db.select().from(orgs).where(eq(orgs.id, orgId));
  await db.update(decks).set({ lockedBy: u2, lockedUntil: exactToken }).where(eq(decks.id, slidesDeck.id));
  await assert.rejects(
    () => saveTurn({
      deck: slidesDeck, org, userId: u1, instruction: "Update", slideIndex: null,
      slides: ["# Updated\n"], values: [], charts: [], reply: "Done",
      lang: "en", noticeLang: "en", rejected: [], userText: "Update", lockToken: exactToken,
    }),
    /turn aborted/,
  );
  await assert.rejects(
    () => saveReply({ deckId: slidesDeck.id, slideIndex: null, reply: "Answer", userId: u1, lockToken: exactToken }),
    /turn aborted/,
  );
});

test("mutation guard: abortLocalTurns checks both userId and token", async () => {
  const deck = await makeDeck("page");
  const t1 = new Date(Date.now() + LOCK_TTL_MS);
  const t2 = new Date(Date.now() + LOCK_TTL_MS + 5_000);
  const w1 = watchTurnStop({ deckId: deck.id, userId: u1, token: t1, pollMs: 60_000 });
  const w2 = watchTurnStop({ deckId: deck.id, userId: u1, token: t2, pollMs: 60_000 });
  try {
    // Wrong userId with same token must NOT abort w1
    abortLocalTurns(deck.id, u2, t1);
    assert.equal(w1.signal.aborted, false, "different userId must not abort local turn");
    // Same userId with t1 must abort ONLY w1, not w2
    abortLocalTurns(deck.id, u1, t1);
    assert.equal(w1.signal.aborted, true);
    assert.equal(w2.signal.aborted, false, "different token must not abort newer local turn");
  } finally {
    w1.dispose();
    w2.dispose();
  }
});

test("mutation guards: runPageTurn and slides/run-turn check abort before calling save", async () => {
  const { runPageTurn } = await import("./run-page-turn");
  const { runTurn } = await import("../slides/run-turn");
  const [org] = await db.select().from(orgs).where(eq(orgs.id, orgId));

  // 1. runPageTurn pre-save stopIfAborted() right after resolveImages
  const pageDeck = await makeDeck("page");
  const pageCtrl = new AbortController();
  let pageSaveCalled = false;
  const pageRes = await runPageTurn({
    deck: pageDeck, userId: u1, message: "Draft", turnId: "t1",
    replyContext: { earlier: [], uiLang: "en" }, author: { name: "Co", kind: "company" },
    attachments: [], read: { files: 0, read: 0 }, signal: pageCtrl.signal, onEvent: () => {}, lockHeld: true,
  }, {
    draft: async function* () {
      yield "<!DOCTYPE html><html><head><title>T</title></head><body>Hi</body></html>";
      yield { stop: "complete", usage: null };
    },
    edit: async () => { throw new Error("unused"); },
    rewrite: async function* () { throw new Error("unused"); },
    resolveImages: async ({ html }) => {
      pageCtrl.abort();
      return { html, generated: 0, uploaded: 0, leftover: 0, over: 0, failed: 0, used: [] };
    },
    save: async () => { pageSaveCalled = true; return { versionId: "v1", version: 1 }; },
    reply: async () => {},
    whyNotStart: async () => null,
    charge: async () => null,
    acquire: async () => true,
    release: async () => {},
    log: async () => {},
    cards: async () => [],
    current: async () => null,
    holder: async () => null,
    clock: { now: Date.now, deadline: (ms) => AbortSignal.timeout(ms) },
  });
  assert.equal(pageRes.status, "aborted");
  assert.equal(pageSaveCalled, false, "runPageTurn must not call save when aborted after resolveImages");

  // 2. slides runTurn pre-save signal.aborted check right after stream completes
  const slidesDeck = await makeDeck("slides");
  const slidesCtrl = new AbortController();
  let slidesSaveCalled = false;
  const slidesRes = await runTurn({
    deck: slidesDeck, org, userId: u1, message: "Make slide", turnId: "t2",
    slideIndex: null, uiLang: "en", slides: ["# Cover\n"], page: false,
    stored: [], data: { values: {}, charts: {} }, sources: [], mayAsk: true,
    signal: slidesCtrl.signal,
  }, {
    stream: async function* () {
      yield "<slide># New</slide><reply>Done</reply>";
      yield { stop: "complete", usage: null };
    },
    save: async () => { slidesSaveCalled = true; return { versionId: "v1", markdown: "# New", data: { values: {}, charts: {} }, notices: [] }; },
    reply: async () => { slidesSaveCalled = true; },
    whyNotStart: async () => null,
    charge: async () => null,
    cards: async () => [],
    log: async () => { slidesCtrl.abort(); },
  });
  assert.equal(slidesRes.status, "aborted");
  assert.equal(slidesSaveCalled, false, "slides runTurn must not call save when aborted right after stream");
});

test("stopLock with messageId directly reports turnStatus: saved (after saveReply without bumping updatedAt), stopped (after prior stop), and failed (after releaseLock)", async () => {
  const deck = await makeDeck("slides");
  const baseUpdatedAt = deck.updatedAt.toISOString();

  // 1. Slides reply-only turn (saveReply): decks.updatedAt is unchanged, yet server directly answers turnStatus === "saved"
  const token1 = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token1);
  const [m1] = await db.insert(deckMessages).values({ deckId: deck.id, userId: u1, role: "user", content: "这页有多少个数字？", attachments: [] }).returning();
  await new Promise((r) => setTimeout(r, 20));
  await saveReply({ deckId: deck.id, slideIndex: null, reply: "一共有 3 个数字。", userId: u1, lockToken: token1 });

  const afterReply = await (stopLock as (deckId: string, userId: string, token: Date, o?: Record<string, unknown>) => Promise<Record<string, unknown>>)(
    deck.id, u1, token1, { messageId: m1.id },
  );
  assert.equal(afterReply.status, "already_free");
  assert.equal(afterReply.changedAt, baseUpdatedAt, "saveReply should not need to bump decks.updatedAt");
  assert.equal(afterReply.turnStatus, "saved", "server must directly report turnStatus=saved after saveReply");

  // 2. Stopped turn retried after lost response (even if updatedAt changed): server directly answers turnStatus === "stopped"
  const token2 = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token2);
  const [m2] = await db.insert(deckMessages).values({ deckId: deck.id, userId: u1, role: "user", content: "把这页改一下", attachments: [] }).returning();
  const firstStop = await stopLock(deck.id, u1, token2);
  assert.equal(firstStop.status, "stopped");
  const retryStop = await (stopLock as (deckId: string, userId: string, token: Date, o?: Record<string, unknown>) => Promise<Record<string, unknown>>)(
    deck.id, u1, token2, { messageId: m2.id },
  );
  assert.equal(retryStop.status, "already_free");
  assert.equal(retryStop.turnStatus, "stopped", "server must directly report turnStatus=stopped when user message was deleted");

  // 3. Failed turn (releaseLock without assistant reply): server directly answers turnStatus === "failed"
  const token3 = await takeLock(deck.id, u1, { renew: false });
  assert.ok(token3);
  const [m3] = await db.insert(deckMessages).values({ deckId: deck.id, userId: u1, role: "user", content: "再试一次", attachments: [] }).returning();
  await releaseLock(deck.id, u1, token3);
  const afterFail = await (stopLock as (deckId: string, userId: string, token: Date, o?: Record<string, unknown>) => Promise<Record<string, unknown>>)(
    deck.id, u1, token3, { messageId: m3.id },
  );
  assert.equal(afterFail.status, "already_free");
  assert.equal(afterFail.turnStatus, "failed", "server must directly report turnStatus=failed when user message has no assistant reply");
});

test("turnStatusOf returns failed (not saved) when another user/turn succeeds after a failed turn", async () => {
  const { turnStatusOf } = await import("./lock");
  const deck = await makeDeck("page");
  const [m1] = await db.insert(deckMessages).values({ deckId: deck.id, userId: u1, role: "user", content: "Failed Turn 1", attachments: [] }).returning();
  await new Promise((r) => setTimeout(r, 20));
  await db.insert(deckMessages).values({ deckId: deck.id, userId: u2, role: "user", content: "Colleague Turn 2", attachments: [] });
  await new Promise((r) => setTimeout(r, 20));
  await db.insert(deckMessages).values({ deckId: deck.id, userId: u2, role: "assistant", content: "Colleague reply", attachments: [] });

  assert.equal(await turnStatusOf(deck.id, m1.id), "failed", "a later turn's assistant reply must not mark an earlier failed turn as saved");
});
