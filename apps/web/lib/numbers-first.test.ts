// What leaves the studio with the slides (presenting, a file, a PDF, a request to the AI, the publish window) waits for the
// numbers typed in the data panel, and stops when one is not saved. The real studio, actions and database; only the
// browser is a stand-in.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import { openTab, type Tab } from "./test-studio";
import test, { afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import type { DeckValue } from "@webdeck/deck";
import { db } from "./db";
import { decks, deckValues, members, orgs, users } from "./db/schema";

const DAYS: DeckValue = { key: "days", label: "Days", value: 45, source: null, edited: null };
const MARKDOWN = "# Offer\n\nFor you\n\n---\n\n## Terms\n\nPaid in {{v:days}} days\n";

before(async () => {
  await migrated();
  await db.insert(users).values({ id: "u1", email: "u1@example.com", name: "u1" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values({ orgId: "org", userId: "u1", role: "admin" });
});

const transaction = db.transaction as (run: unknown) => Promise<unknown>;
const timeout = globalThis.setTimeout;
/** Saves on their way: none of them may arrive in the next test. */
const sent = new Set<Promise<unknown>>();
let answer = () => {};
afterEach(async () => { answer(); await Promise.allSettled(sent); sent.clear(); Object.assign(db, { transaction }); globalThis.setTimeout = timeout; });
const wait = (ms: number) => new Promise((r) => timeout(r, ms));
/** What happens to a number on its way to the database, from here on. */
const onTheWay = (first: () => Promise<unknown>) => Object.assign(db, {
  transaction: (run: unknown) => { const saved = first().then(() => transaction.call(db, run)); sent.add(saved); return saved; },
});

const stored = async () => (await db.select().from(deckValues).where(and(eq(deckValues.deckId, "d1"), eq(deckValues.key, "days"))))[0].data.value;
const colleague = (value: number) => db.update(deckValues).set({ data: { ...DAYS, value } }).where(eq(deckValues.deckId, "d1"));
/** The studio at the slide with the number, with what the server had stored each time something left. */
async function sits() {
  await db.delete(decks);
  await db.insert(decks).values({ id: "d1", orgId: "org", ownerId: "u1", kind: "slides", title: "Q", lang: "en", theme: "vault", markdown: MARKDOWN, visibility: "org" });
  await db.insert(deckValues).values({ deckId: "d1", key: "days", data: DAYS });
  const tab = await openTab("slides", { markdown: MARKDOWN, data: { values: { days: DAYS }, charts: {} } });
  await tab.type("Make it shorter");
  await tab.pick("Terms");
  await tab.press("Data");
  const left: { what: string; value: Promise<unknown> }[] = [];
  tab.outs.out = (what) => left.push({ what, value: stored() });
  return {
    tab, left,
    types: (text: string) => tab.does(() => tab.field("Days").props.onChange!({ target: { value: text } })),
    leavesField: () => tab.does(() => (tab.field("Days").props.onBlur as () => void)()),
    until: async (ok: () => boolean) => { for (const end = Date.now() + 3000; !ok() && Date.now() < end;) await tab.does(() => wait(20)); return ok(); },
  };
}

const fromMenu = async (tab: Tab, item: string) => { await tab.press("More"); await tab.press(item); };
const EXITS: Record<string, (tab: Tab) => Promise<unknown>> = {
  "/api/decks/d1/preview?mode=present": (tab) => tab.press("Present"),
  "/api/decks/d1/preview?download=1": (tab) => fromMenu(tab, "Download"),
  "/api/decks/d1/pdf": (tab) => fromMenu(tab, "Export PDF"),
  "/api/slides/d1/chat": async (tab) => { await tab.press("AI"); await tab.send(); },
  refresh: (tab) => tab.press("Publish"),
};
const at = (name: string, run: () => Promise<void>) => test(name, async () => { await actAs("u1", run); });

for (const [exit, goes] of Object.entries(EXITS)) {
  // Safari leaves the caret in the field when a button is pressed
  for (const [how, blurs] of [["has just left the field", true], ["is still in the field", false]] as const) at(`${exit}: the person ${how}, and the server has the number first`, async () => {
    const s = await sits();
    onTheWay(() => wait(200));
    await s.types("60");
    if (blurs) await s.leavesField();
    await goes(s.tab);
    assert.ok(await s.until(() => s.left.some((l) => l.what === exit)), "it never went on");
    assert.equal(await s.left.find((l) => l.what === exit)!.value, 60);
  });

  at(`${exit}: a number that cannot be saved stops it, is named, and stays in the field`, async () => {
    const s = await sits();
    onTheWay(async () => { throw new Error("no connection"); });
    await s.types("60");
    await s.leavesField();
    await goes(s.tab);
    assert.ok(await s.until(() => /“Days” is not saved yet/.test(s.tab.text())), s.tab.text());
    assert.deepEqual(s.left.map((l) => l.what), []);
    assert.equal(s.tab.field("Days").props.value, "60");
    assert.ok(s.tab.outs.windows.every((w) => w.closed), "an empty window stays open");
    // the connection is back
    Object.assign(db, { transaction });
    await s.tab.press("Save again and continue");
    assert.ok(await s.until(() => s.left.some((l) => l.what === exit)), "it never went on");
    assert.equal(await s.left.find((l) => l.what === exit)!.value, 60);
    assert.doesNotMatch(s.tab.text(), /is not saved yet/);
  });
}

for (const [why, typed, first] of [["is no number", "6o", async () => {}], ["was changed by a colleague", "60", () => colleague(50)]] as const) at(`what is typed ${why}: presenting stops until the person has decided`, async () => {
  const s = await sits();
  await first();
  await s.types(typed);
  await s.tab.press("Present");
  assert.ok(await s.until(() => /“Days” is not saved yet/.test(s.tab.text())), s.tab.text());
  assert.deepEqual(s.left.map((l) => l.what), []);
  assert.equal(s.tab.field("Days").props.value, typed);
  assert.throws(() => s.tab.button("Save again and continue"), "saving the same again changes nothing");
  await s.types("70");
  if (why === "was changed by a colleague") await s.tab.press("Use mine"); else await s.leavesField();
  assert.ok(await s.until(() => !/is not saved yet/.test(s.tab.text())), "the note stays");
  await s.tab.press("Present");
  assert.ok(await s.until(() => s.left.length > 0));
  assert.equal(await s.left[0].value, 70);
});

at("a server that never answers is not waited for without end, and its late answer still counts", async () => {
  const s = await sits();
  onTheWay(() => new Promise<void>((r) => { answer = r; }));
  // the studio's patience, shortened
  globalThis.setTimeout = ((f: () => void, ms?: number, ...more: []) => timeout(f, ms && ms >= 5000 ? 100 : ms, ...more)) as typeof setTimeout;
  await s.types("60");
  await s.leavesField();
  await s.tab.press("Present");
  assert.ok(await s.until(() => /“Days” is not saved yet/.test(s.tab.text())), s.tab.text());
  assert.deepEqual(s.left.map((l) => l.what), []);
  assert.equal(s.tab.field("Days").props.value, "60");
  await s.tab.does(answer);
  assert.ok(await s.until(() => !/is not saved yet/.test(s.tab.text())), "the note stays");
  assert.equal(await stored(), 60);
});

at("a number typed for a slide that is gone holds nothing up", async () => {
  const s = await sits();
  await s.types("6o");
  await s.leavesField();
  await s.tab.press("Advanced");
  s.tab.replies.push(true);
  await s.tab.press("Delete slide");
  await s.tab.press("Present");
  assert.ok(await s.until(() => s.left.length > 0), s.tab.text());
});
