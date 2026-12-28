// Clicking words in the studio of a free page: the real studio, actions and database. The preview is a stand-in that sends
// what a page can send, also what a script in it could make up. Real browsers are walked through apart from this.
import { actAs } from "../test-session";
import { migrated } from "../db/test-db";
import { openTab, type Tab } from "../test-studio";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { deckVersions, decks, members, orgs, users } from "../db/schema";
import { createPageVersion } from "../publish";
import { translate } from "../i18n/core";
import { acquireLock } from "./lock";
import { NO_EDIT_ON_PHONE } from "./phone";
import { markRuns } from "./text-runs";

const HTML = `<!doctype html><html lang="en"><head><title>Party</title></head><body><h1>Company party</h1><p>At 6 pm</p></body></html>`;
before(async () => {
  await migrated();
  await db.insert(users).values([{ id: "u1", email: "u1@example.com", name: "u1" }, { id: "u2", email: "u2@example.com", name: "Bob" }]);
  await db.insert(orgs).values({ id: "org", name: "Org", slug: "org" });
  await db.insert(members).values([{ orgId: "org", userId: "u1", role: "admin" }, { orgId: "org", userId: "u2", role: "admin" }]);
});

type El = ReturnType<Tab["frames"]>[number];
type Fields = { value: string; selectionStart: number; focus(): void; blur(): void };
const COMPUTER = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", platform: "Win32" }, PHONE = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)", platform: "iPhone" };
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
let close = async () => {};

async function opens({ device = COMPUTER, me = "u1" } = {}) {
  await close();
  await db.delete(decks);
  const [row] = await db.insert(decks).values({ id: "d1", orgId: "org", ownerId: "u1", kind: "page", title: "Party", lang: "en", visibility: "org" }).returning();
  const { versionId } = await createPageVersion(row, HTML, "u1", "first", null);
  Object.defineProperty(globalThis, "navigator", { value: device, configurable: true });
  const tab = await openTab("page", { versionId }, { me });
  close = () => tab.leave();
  const does = (what: () => unknown) => actAs(me, async () => {
    await tab.does(async () => { await what(); await wait(); });
    for (let i = 0; i < 500 && tab.text()!.includes("Saving…"); i++) await tab.does(() => wait());
  });
  let focused = true;
  Object.assign(document, { hasFocus: () => focused });
  const dispatch = (type: string, more: object) => window.dispatchEvent({ type, ...more } as Event);

  const frame = tab.frames()[0], stage = frame.parentNode!;
  Object.assign(stage, { clientWidth: 800, clientHeight: 600, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  const told: Record<string, unknown>[] = [], inner = { postMessage: (m: Record<string, unknown>) => told.push(m) };
  /** The preview is loaded with what is stored now. */
  const loads = async () => {
    const { currentVersionId } = (await db.select().from(decks))[0];
    const [v] = await db.select().from(deckVersions).where(eq(deckVersions.id, currentVersionId!));
    Object.assign(frame, { contentWindow: { frames: [inner] }, contentDocument: { getElementById: () => ({ textContent: JSON.stringify({ version: v.id, texts: markRuns(v.html).texts }) }) } });
    await does(() => dispatch("message", { source: inner, data: { type: "wd:ready" } }));
  };
  await loads();
  const box = () => tab.frames()[0].parentNode!.all().find((n) => n.tagName === "TEXTAREA") as (El & Fields) | undefined;
  const says = (data: object, source: unknown = inner) => does(() => dispatch("message", { source, data }));
  const words = (run: number, shown: string, more: object = {}) => ({ type: "wd:words", shown, runs: [run], nth: 0, lines: [[10, 10 + run * 40, 100, 20]], size: 20, weight: 400, href: null, ...more });
  const event = { button: 0, clientX: 20, clientY: 20, ctrlKey: false, metaKey: false, preventDefault() {}, stopPropagation() {} };
  const area = () => stage.all().find((n) => n.props.className === "absolute cursor-text");
  return {
    tab, does, told, inner, loads, says, words, box, dispatch, area, stage,
    /** The pointer comes to the words and presses, as with a mouse. */
    click: async (run: number, shown: string, more: object = {}, keys: object = {}) => {
      await says(words(run, shown, more));
      const at = area();
      if (at) await does(() => { (at.props as Record<string, (e: object) => void>).onMouseDown({ ...event, ...keys }); const b = box(); if (b) Object.assign(b, { blur() { (b.props as { onBlur(): void }).onBlur(); } }); });
    },
    type: (text: string) => does(() => { const b = box()!; b.value = text; (b.props as { onInput(e: object): void }).onInput({ currentTarget: b }); }),
    key: (key: string, more: object = {}) => does(() => (box()!.props as { onKeyDown(e: object): void }).onKeyDown({ ...event, key, shiftKey: false, keyCode: 0, nativeEvent: { isComposing: false }, ...more })),
    composition: (which: "Start" | "End") => does(() => { const b = box()!; (b.props as Record<string, (e: object) => void>)[`onComposition${which}`]({ currentTarget: b }); }),
    pressElsewhere: () => does(() => dispatch("mousedown", { target: {} })),
    /** The caret leaves the box without anything being pressed here. */
    caretGoes: async (to: unknown, otherWindow = false) => { focused = !otherWindow; await does(() => { tab.focus(to as El); (box()!.props as { onBlur(): void }).onBlur(); }); focused = true; },
    html: async () => { const [d] = await db.select().from(decks); return (await db.select().from(deckVersions).where(eq(deckVersions.id, d.currentVersionId!)))[0].html; },
    versions: async () => (await db.select().from(deckVersions)).length,
  };
}

test("a click on words opens a box with them, a press elsewhere saves, undo takes it back, and the preview is not loaded again", async () => {
  const s = await opens();
  await s.click(0, "Company party");
  assert.ok(s.box(), "open at once");
  assert.ok(s.box() === (document.activeElement as unknown), "with the caret in it");
  assert.ok(s.told.some((m) => m.type === "wd:press"), "and the page does what a click does");
  await s.type("Company evening");
  assert.equal(await s.html(), HTML, "nothing is saved while somebody types");
  await s.pressElsewhere();
  assert.ok(!s.box());
  assert.equal(await s.html(), HTML.replace("Company party", "Company evening"));
  assert.ok(s.tab.text()!.includes("Saved"));
  const src = s.tab.frames()[0].props.src;
  await s.does(() => (s.tab.button("Undo").props.onClick as () => void)());
  assert.equal(await s.html(), HTML);
  assert.equal(s.tab.frames()[0].props.src, src);
  assert.equal(await s.versions(), 2);
});

test("a preview that was there before the studio could listen is asked whether it is ready", async () => {
  const s = await opens();
  Object.defineProperty(Object.getPrototypeOf(s.tab.frames()[0]), "contentWindow", { get: () => ({ frames: [s.inner] }), set(v) { Object.defineProperty(this, "contentWindow", { value: v, writable: true }); }, configurable: true });
  s.told.length = 0;
  await s.tab.reload();
  assert.ok(s.told.some((m) => m.type === "wd:hello"));
});

test("from one text straight to the next, no word is lost", async () => {
  const s = await opens();
  await s.click(0, "Company party");
  await s.type("Company evening");
  await s.click(1, "At 6 pm");
  await s.type("At 7 pm");
  await s.key("Enter");
  assert.equal(await s.html(), HTML.replace("Company party", "Company evening").replace("6 pm", "7 pm"));
});

test("made-up messages change nothing: no box without a click here, no words but the server's, nothing saved", async () => {
  const s = await opens();
  await s.says({ type: "wd:save", run: 0, was: "Company party", text: "HACKED" });
  await s.says({ type: "wd:put", run: 0, was: "Company party", nth: 0, text: "HACKED" });
  await s.says(s.words(0, "Company party"));
  assert.ok(!s.box(), "pointing opens nothing");
  await s.says({ ...s.words(0, "Company party"), tapped: true }, {});
  assert.ok(!s.box(), "nor does a window that is not the preview");
  await s.click(0, "HACKED");
  assert.ok(!s.box(), "words that are not the server's");
  s.tab.focus(s.stage);
  Object.assign(s.stage, { closest: () => s.stage });
  await s.says({ ...s.words(0, "Company party"), tapped: true });
  assert.ok(!s.box(), "nor anything while somebody types in another field");
  s.tab.focus(null);
  await s.click(0, "Company party");
  await s.says({ ...s.words(1, "At 6 pm"), tapped: true });
  assert.equal(s.box()!.props.defaultValue, "Company party", "nor in the middle of typing");
  await s.type("Mine");
  await s.key("Enter");
  assert.equal(await s.html(), HTML.replace("Company party", "Mine"));
});

test("a page that takes the caret away gets it taken back; one that goes on loses the words to nobody", async () => {
  const s = await opens(), frame = s.tab.frames()[0];
  let letGo = 0;
  Object.assign(frame, { blur: () => { letGo++; } });
  await s.click(0, "Company party");
  assert.equal(letGo, 1, "Firefox moves the caret out of the preview only after this");
  await s.type("Company ev");
  for (let i = 0; i < 2; i++) { await s.caretGoes(frame); assert.ok(s.box() === (document.activeElement as unknown)); }
  await s.caretGoes(frame);
  assert.ok(!s.box());
  assert.match(s.tab.text()!, /keeps interrupting your typing/);
  assert.match(s.tab.text()!, /Your text: Company ev/);
  assert.equal(await s.html(), HTML, "half a sentence is not saved");
  await s.click(0, "Company party");
  assert.ok(!s.box(), "and it stays off");
});

test("an input method: nothing is saved before it is done, and Enter that picks a word closes nothing", async () => {
  const s = await opens();
  await s.click(0, "Company party");
  await s.composition("Start");
  await s.type("nian");
  await s.key("Enter", { nativeEvent: { isComposing: true } });
  await s.key("Enter", { keyCode: 229 });
  await s.key("Escape", { nativeEvent: { isComposing: true } });
  assert.ok(s.box());
  await s.caretGoes(null, true);
  assert.equal(await s.html(), HTML, "another window, in the middle of a word");
  s.box()!.value = "年会";
  await s.composition("End");
  await s.key("Enter");
  assert.equal(await s.html(), HTML.replace("Company party", "年会"));
});

test("to another window and back: the words are saved, and the box stays", async () => {
  const s = await opens();
  await s.click(0, "Company party");
  await s.type("Company evening");
  await s.caretGoes(null, true);
  assert.equal(await s.html(), HTML.replace("Company party", "Company evening"));
  assert.ok(s.box());
});

test("while the AI writes nothing opens, and words typed as it began are kept and saved later", async () => {
  const s = await opens();
  await s.click(0, "Company party");
  await s.type("Company evening");
  await acquireLock("d1", "u2", { renew: false });
  await s.pressElsewhere();
  assert.match(s.tab.text()!, /Bob is having the AI edit this page.*Your text: Company evening/);
  assert.equal(await s.html(), HTML);
  await db.update(decks).set({ lockedBy: null, lockedUntil: null });
  await s.does(() => (s.tab.button("retry").props.onClick as () => void)());
  assert.equal(await s.html(), HTML.replace("Company party", "Company evening"));
  assert.doesNotMatch(s.tab.text()!, /Your text/);

  s.tab.answers.push("never");
  await s.does(() => s.tab.type("Make it blue"));
  await s.does(() => s.tab.send());
  await s.click(0, "Company evening");
  assert.ok(!s.box());
});

test("somebody else's version came first: the words are kept, and go into the new one", async () => {
  const s = await opens();
  await s.click(1, "At 6 pm");
  await s.type("At 7 pm");
  const [d] = await db.select().from(decks);
  const theirs = await createPageVersion(d, HTML.replace("Company party", "Company ball"), "u2", "AI", d.currentVersionId);
  s.tab.project.versionId = theirs.versionId;
  await s.pressElsewhere();
  assert.match(s.tab.text()!, /Your text: At 7 pm/);
  assert.ok(String(s.tab.frames()[0].props.src).endsWith(theirs.versionId), "the new version is shown");
  await s.loads();
  await s.does(() => (s.tab.button("retry").props.onClick as () => void)());
  assert.equal(await s.html(), HTML.replace("Company party", "Company ball").replace("6 pm", "7 pm"));
});

test("all words of a text deleted: nothing changed, said so, with the way to the AI", async () => {
  const s = await opens();
  await s.click(0, "Company party");
  await s.type("  ");
  await s.key("Enter");
  assert.equal(await s.html(), HTML);
  assert.match(s.tab.text()!, /Nothing was changed/);
  s.tab.button("Ask AI");
});

test("on a phone a tap says where words can be changed, with the way to the AI", async () => {
  const s = await opens({ device: PHONE });
  await s.says(s.words(0, "Company party"));
  assert.ok(!s.area());
  await s.says({ ...s.words(0, "Company party"), tapped: true });
  assert.ok(!s.box());
  assert.ok(s.tab.text()!.includes(translate("en", NO_EDIT_ON_PHONE)));
  await s.does(() => (s.tab.button("Ask AI").props.onClick as () => void)());
  assert.ok(!s.tab.text()!.includes(translate("en", NO_EDIT_ON_PHONE)));
  assert.ok(s.tab.inBox());
});

test("words a script of the page wrote: a tap says so", async () => {
  const s = await opens();
  await s.says({ ...s.words(0, "1,240"), runs: [], tapped: true });
  assert.ok(!s.box());
  assert.match(s.tab.text()!, /The page writes this text by itself/);
});

test("a link that leaves the page is typed over, and opened with Ctrl", async () => {
  const s = await opens(), href = "https://example.com/";
  const opened: string[] = [];
  Object.assign(window, { open: (url: string) => void opened.push(url) });
  await s.says(s.words(0, "Company party", { href }));
  assert.match(s.tab.text()!, /Hold Ctrl and click to open the link/);
  await s.click(0, "Company party", { href }, { ctrlKey: true });
  assert.ok(!s.box());
  await s.does(() => (s.area()!.props as { onClick(e: object): void }).onClick({ ctrlKey: true }));
  assert.deepEqual(opened, [href]);
  await s.click(0, "Company party", { href });
  assert.ok(s.box());
  assert.ok(!s.told.some((m) => m.type === "wd:press"));
});
