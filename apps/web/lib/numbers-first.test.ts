// What leaves the studio with the slides (presenting, a file, a PDF, a request to the AI, the publish window) waits for the
// numbers typed in the data panel, and stops when one is not saved. The real studio, actions and database; only the
// browser is a stand-in.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import { openTab, type Project, type Tab } from "./test-studio";
import test, { afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import type { DeckValue } from "@webdeck/deck";
import { db } from "./db";
import { decks, deckValues, deckVersions, members, orgs, users } from "./db/schema";

const DAYS: DeckValue = { key: "days", label: "Days", value: 45, source: null, edited: null };
/** More numbers of the same slide: what holds up one holds up the others. */
const MORE = ["Rate", "Fee", "Tax", "Port", "Crate"].map((label): DeckValue => ({ ...DAYS, key: label.toLowerCase(), label }));
const VALUES = [DAYS, ...MORE];
const MARKDOWN = `# Offer\n\nFor you\n\n---\n\n## Terms\n\nPaid in {{v:days}} days ${MORE.map((v) => `{{v:${v.key}}}`).join(" ")}\n`;

before(async () => {
  await migrated();
  await db.insert(users).values({ id: "u1", email: "u1@example.com", name: "u1" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values({ orgId: "org", userId: "u1", role: "admin" });
});

const transaction = db.transaction as (run: unknown) => Promise<unknown>;
const update = db.update;
const timeout = globalThis.setTimeout, clear = globalThis.clearTimeout;
/** Saves on their way: none of them may arrive in the next test. */
const sent = new Set<Promise<unknown>>();
let answer = () => {};
afterEach(async () => { answer(); await Promise.allSettled(sent); sent.clear(); Object.assign(db, { transaction, update }); globalThis.setTimeout = timeout; globalThis.clearTimeout = clear; });
const wait = (ms: number) => new Promise((r) => timeout(r, ms));
/** What happens to a number on its way to the database, from here on. */
const onTheWay = (first: () => Promise<unknown>) => Object.assign(db, {
  transaction: (run: unknown) => { const saved = first().then(() => transaction.call(db, run)); sent.add(saved); return saved; },
});

/** Saves whose answers are held back, before or after the server has the number, in the order they were sent. */
let waiting: (() => void)[] = [];
const held = (when: "before" | "after") => {
  answer = () => waiting.splice(0).forEach((go) => go());
  Object.assign(db, { transaction: (run: unknown) => {
    const gate = () => new Promise<void>((r) => waiting.push(r));
    const saved = when === "before" ? gate().then(() => transaction.call(db, run)) : transaction.call(db, run).then((r) => gate().then(() => r));
    sent.add(saved);
    return saved;
  } });
};
/** The server has the number, and its answer never comes through. */
const answerLost = () => Object.assign(db, { transaction: async (run: unknown) => { await transaction.call(db, run); throw new Error("lost"); } });
/** The studio's long waits, on a clock that only the test moves on. */
let long = new Map<object, { at: number; f: () => void }>(), clock = 0;
const stopClock = () => {
  long = new Map(); clock = 0;
  globalThis.setTimeout = ((f: () => void, ms?: number, ...more: []) => {
    if (!ms || ms < 5000) return timeout(f, ms, ...more);
    const id = {};
    long.set(id, { at: clock + ms, f });
    return id;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: object) => { if (!long.delete(id)) clear(id as never); }) as typeof clearTimeout;
};
const passes = (tab: Tab, ms: number) => tab.does(() => {
  clock += ms;
  for (const [id, { at, f }] of [...long]) if (at <= clock && long.delete(id)) f();
});

const stored = async (key = "days") => (await db.select().from(deckValues).where(and(eq(deckValues.deckId, "d1"), eq(deckValues.key, key))))[0].data.value;
const colleague = (value: number) => db.update(deckValues).set({ data: { ...DAYS, value } }).where(and(eq(deckValues.deckId, "d1"), eq(deckValues.key, "days")));
/** The studio at the slide with the number, with what the server had stored each time something left. */
async function sits(has: Partial<Project> = {}) {
  await db.delete(decks);
  await db.insert(decks).values({ id: "d1", orgId: "org", ownerId: "u1", kind: "slides", title: "Q", lang: "en", theme: "vault", markdown: MARKDOWN, visibility: "org" });
  await db.insert(deckValues).values(VALUES.map((data) => ({ deckId: "d1", key: data.key, data })));
  const tab = await openTab("slides", { markdown: MARKDOWN, data: { values: Object.fromEntries(VALUES.map((v) => [v.key, v])), charts: {} }, ...has });
  await tab.type("Make it shorter");
  await tab.pick("Terms");
  await tab.press("Data");
  const left: { what: string; value: Promise<unknown> }[] = [];
  tab.outs.out = (what) => left.push({ what, value: stored() });
  return {
    tab, left,
    types: (text: string, field = "Days") => tab.does(() => tab.field(field).props.onChange!({ target: { value: text } })),
    leavesField: (field = "Days") => tab.does(() => (tab.field(field).props.onBlur as () => void)()),
    escapes: () => tab.does(() => (tab.field("Days").props.onKeyDown as (e: object) => void)({ key: "Escape" })),
    shows: () => tab.field("Days").props.value,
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
  stopClock();
  await s.types("60");
  await s.leavesField();
  await s.tab.press("Present");
  await passes(s.tab, 8000);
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

const STOPPED = /“Days” is not saved yet/, ASKED = /was just changed to 50 somewhere else/;
/** 60 is typed and presenting stops, because no answer has come. */
async function stopsAt60(when: "before" | "after") {
  const s = await sits();
  held(when);
  stopClock();
  await s.types("60");
  await s.tab.press("Present");
  await passes(s.tab, 8000);
  assert.ok(await s.until(() => STOPPED.test(s.tab.text())), s.tab.text());
  assert.deepEqual(s.left.map((l) => l.what), []);
  return s;
}
/** Presents, and compares what the person sees with what the customer gets. */
async function presents(s: Awaited<ReturnType<typeof sits>>, value: number) {
  await s.tab.press("Present");
  assert.ok(await s.until(() => s.left.length > 0), s.tab.text());
  assert.equal(await s.left[0].value, value);
  assert.equal(s.shows(), String(value));
}

at("a colleague's number that a late answer brings is not replaced by one typed since: the person is asked", async () => {
  const s = await stopsAt60("before");
  await colleague(50);
  await s.types("70");
  await s.tab.does(answer);
  Object.assign(db, { transaction });
  await s.tab.does(() => wait(100));
  await s.tab.press("Present");
  assert.ok(await s.until(() => ASKED.test(s.tab.text())), s.tab.text());
  assert.deepEqual(s.left.map((l) => l.what), []);
  assert.equal(await stored(), 50);
  assert.equal(s.shows(), "70");
  await s.tab.press("Use mine");
  assert.ok(await s.until(() => !ASKED.test(s.tab.text())));
  await presents(s, 70);
});

const BACK: Record<string, (s: Awaited<ReturnType<typeof sits>>) => Promise<unknown>> = {
  "typed 45 again": (s) => s.types("45"), "pressed Escape": (s) => s.escapes(), "emptied the field": (s) => s.types(""),
};
for (const [how, goesBack] of Object.entries(BACK)) {
  at(`60 is on its way when the person has ${how}: nobody is shown 60`, async () => {
    const s = await stopsAt60("after");
    await goesBack(s);
    await s.tab.press("Present");
    // the answer does not come this time either
    await passes(s.tab, 8000);
    assert.ok(await s.until(() => !!s.tab.outs.windows[1]?.closed), "it waits without end");
    assert.deepEqual(s.left.map((l) => l.what), []);
    Object.assign(db, { transaction });
    await s.tab.press("Present");
    await s.tab.does(answer);
    assert.ok(await s.until(() => s.left.length > 0), s.tab.text());
    assert.equal(await s.left[0].value, 45);
    assert.equal(s.shows(), "45");
  });

  at(`60 was saved, its answer got lost, and the person has ${how}: nobody is shown 60`, async () => {
    const s = await sits();
    answerLost();
    await s.types("60");
    await s.leavesField();
    assert.ok(await s.until(() => /Not saved/.test(s.tab.text())), s.tab.text());
    Object.assign(db, { transaction });
    await goesBack(s);
    await presents(s, 45);
  });
}

at("a save that got lost, a colleague's number, and back to the first: the person is asked", async () => {
  const s = await sits();
  answerLost();
  await s.types("60");
  await s.leavesField();
  Object.assign(db, { transaction });
  await colleague(50);
  await s.types("45");
  await s.tab.press("Present");
  assert.ok(await s.until(() => ASKED.test(s.tab.text())), s.tab.text());
  assert.deepEqual(s.left.map((l) => l.what), []);
  await s.tab.press("Use the latest");
  await presents(s, 50);
});

at("what the person saved themselves is not called changed elsewhere", async () => {
  const s = await sits();
  answerLost();
  await s.types("60");
  await s.leavesField();
  Object.assign(db, { transaction });
  await s.types("70");
  await presents(s, 70);
  assert.doesNotMatch(s.tab.text(), /somewhere else/);
});

const ARRIVES: Record<string, (s: Awaited<ReturnType<typeof sits>>) => Promise<unknown>> = {
  "the answer for another number": async (s) => { await s.types("9", "Rate"); await s.leavesField("Rate"); },
  "the page read again": async (s) => {
    s.tab.project.changedAt = "2026-12-24T00:00:00.000Z";
    s.tab.project.data = { values: Object.fromEntries([{ ...DAYS, value: 50 }, ...MORE].map((v) => [v.key, v])), charts: {} };
    await s.tab.does(() => s.tab.router.refresh());
    s.left.length = 0;
  },
};
for (const [what, arrives] of Object.entries(ARRIVES)) at(`${what} brings a colleague's number while 70 is typed: the person is asked`, async () => {
  const s = await sits();
  await s.types("70");
  await colleague(50);
  await arrives(s);
  await s.tab.press("Present");
  assert.ok(await s.until(() => ASKED.test(s.tab.text())), s.tab.text());
  assert.deepEqual(s.left.map((l) => l.what), []);
  assert.equal(await stored(), 50);
});

at("a late answer leaves alone what is typed since", async () => {
  const s = await stopsAt60("after");
  await s.types("7");
  await s.tab.does(answer);
  Object.assign(db, { transaction });
  await s.tab.does(() => wait(100));
  assert.equal(s.shows(), "7");
  assert.equal(await stored(), 60, "what is still being typed was sent");
  await s.types("70");
  await presents(s, 70);
});

/** Every number is typed and presenting waits; then each answer takes `ms`. */
async function slowNumbers(ms: number, answers: number) {
  const s = await sits();
  held("before");
  stopClock();
  for (const { label } of VALUES) await s.types("60", label);
  await s.tab.press("Present");
  for (let i = 0; i < answers; i++) {
    assert.ok(await s.until(() => waiting.length > 0), "nothing is on its way");
    await passes(s.tab, ms);
    assert.doesNotMatch(s.tab.text(), /is not saved yet/, `it stopped after ${clock} ms`);
    await s.tab.does(() => waiting.shift()!());
  }
  return s;
}
at("six numbers of 1.5 s each are not taken for one that takes 9 s", async () => {
  const s = await slowNumbers(1500, VALUES.length);
  assert.ok(await s.until(() => s.left.length > 0), s.tab.text());
  for (const { key } of VALUES) assert.equal(await stored(key), 60);
});

at("many slow numbers are not waited for without end either", async () => {
  const s = await slowNumbers(7000, 4);
  await passes(s.tab, 2000);
  assert.ok(await s.until(() => /is not saved yet/.test(s.tab.text())), s.tab.text());
  assert.deepEqual(s.left.map((l) => l.what), []);
});

at("the number is saved after all: the stopped note clears without a continue banner, and Present opens with 60", async () => {
  const s = await stopsAt60("before");
  await s.tab.does(answer);
  Object.assign(db, { transaction });
  assert.ok(await s.until(() => !STOPPED.test(s.tab.text())), s.tab.text());
  assert.doesNotMatch(s.tab.text(), /can go on now/);
  assert.throws(() => s.tab.button("Continue"));
  assert.deepEqual(s.left.map((l) => l.what), []);
  await presents(s, 60);
});

at("presenting stopped for unsaved text, then a number is typed offline: Save again and continue saves the number first", async () => {
  const s = await sits();
  onTheWay(async () => { throw new Error("no connection"); });
  Object.assign(db, { update: () => { throw new Error("no connection"); } });
  await s.tab.does(() => { const p = s.tab.preview(); p.onSource(p.source.replace("For you", "For them"), "typing", p.source); });
  await s.tab.press("Present");
  assert.ok(await s.until(() => /Your last changes are not saved yet/.test(s.tab.text())), s.tab.text());
  assert.deepEqual(s.left.map((l) => l.what), []);
  await s.types("60");
  await s.leavesField();
  assert.ok(await s.until(() => STOPPED.test(s.tab.text()) && /Not saved/.test(s.tab.text())), s.tab.text());
  // the connection is back and the text saves on its own
  Object.assign(db, { transaction, update });
  await s.tab.does(() => window.dispatchEvent(new Event("online")));
  assert.ok(await s.until(() => !/Your last changes are not saved yet/.test(s.tab.text())), s.tab.text());
  assert.ok(STOPPED.test(s.tab.text()), s.tab.text());
  await s.tab.press("Save again and continue");
  assert.ok(await s.until(() => s.left.length > 0), s.tab.text());
  assert.equal(await s.left[0].value, 60);
  assert.equal(await stored(), 60);
  assert.doesNotMatch(s.tab.text(), /can go on now/);
});

const VERSION = { version: 1, id: "v1", note: "", at: "2026-12-22T00:00:00.000Z", published: false };
/** What the person does, and whether it has happened. */
const STEPS: Record<string, { does: (tab: Tab) => Promise<unknown>; done: (tab: Tab) => Promise<boolean> }> = {
  submitting: { does: (tab) => tab.press("Submit"), done: async () => (await db.select().from(decks))[0].submittedAt !== null },
  "going back to a version": {
    does: async (tab) => { await fromMenu(tab, "Versions"); tab.replies.push(true, true); await tab.press("Restore this version"); },
    done: async () => (await db.select().from(deckVersions)).length > 1,
  },
  "the languages": { does: (tab) => fromMenu(tab, "Languages"), done: async (tab) => tab.window() !== null },
};
for (const [step, { does, done }] of Object.entries(STEPS)) at(`${step} waits for the number, and does not happen without it`, async () => {
  const s = await sits({ versions: [VERSION] });
  await db.insert(deckVersions).values({ id: "v1", deckId: "d1", version: 1, markdown: MARKDOWN, html: "", slides: 2, data: { values: Object.fromEntries(VALUES.map((v) => [v.key, v])), charts: {} }, createdBy: "u1" });
  onTheWay(async () => { throw new Error("no connection"); });
  await s.types("60");
  await does(s.tab);
  assert.ok(await s.until(() => STOPPED.test(s.tab.text())), s.tab.text());
  assert.equal(await done(s.tab), false);
  Object.assign(db, { transaction });
  await s.tab.press("Save again and continue");
  for (let i = 0; i < 100 && !(await done(s.tab)); i++) await s.tab.does(() => wait(20));
  assert.ok(await done(s.tab), s.tab.text());
  // going back keeps what it replaced, with the number
  if (step === "going back to a version") assert.ok((await db.select().from(deckVersions)).some((v) => v.data?.values.days.value === 60), "the number is in no version");
  else assert.equal(await stored(), 60);
});
