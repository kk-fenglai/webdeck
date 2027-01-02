// Clicking words in the studio of a free page: the real studio, actions and database. The preview is a stand-in that sends
// what a page can send, also what a script in it could make up. Real browsers are walked through apart from this.
import { actAs } from "../test-session";
import { migrated } from "../db/test-db";
import { openTab, type Tab } from "../test-studio";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { deckVersions, decks, members, orgs, users } from "../db/schema";
import { createPageVersion, savePageText } from "../publish";
import { restorePageVersion } from "@/app/(admin)/pages/actions";
import { translate } from "../i18n/core";
import { SLOW_STEP_MS } from "@/components/turn-status";
import { EDIT_RUNTIME } from "./edit-runtime";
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

async function opens({ device = COMPUTER, me = "u1", html = HTML } = {}) {
  await close();
  await db.delete(decks);
  const [row] = await db.insert(decks).values({ id: "d1", orgId: "org", ownerId: "u1", kind: "page", title: "Party", lang: "en", visibility: "org" }).returning();
  const { versionId } = await createPageVersion(row, html, "u1", "first", null);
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

  let frame = tab.frames()[0], stage = frame.parentNode!;
  const laidOut = () => {
    frame = tab.frames()[0]; stage = frame.parentNode!;
    Object.assign(stage, { clientWidth: 800, clientHeight: 600, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  };
  laidOut();
  const told: Record<string, unknown>[] = [], inner = { postMessage: (m: Record<string, unknown>) => told.push(m) };
  /** The preview is loaded with what is stored now. */
  const loads = async () => {
    const { currentVersionId } = (await db.select().from(decks))[0];
    const [v] = await db.select().from(deckVersions).where(eq(deckVersions.id, currentVersionId!));
    Object.assign(frame, { contentWindow: { frames: [inner] }, contentDocument: { getElementById: () => ({ textContent: JSON.stringify({ version: v.id, texts: markRuns(v.html).texts, mark: createHash("sha256").update(v.html).digest("hex") }) }) } });
    await does(() => dispatch("message", { source: inner, data: { type: "wd:ready" } }));
  };
  await loads();
  const box = () => tab.frames()[0].parentNode!.all().find((n) => n.tagName === "TEXTAREA") as (El & Fields) | undefined;
  const says = (data: object, source: unknown = inner) => does(() => dispatch("message", { source, data }));
  const words = (run: number, shown: string, more: object = {}) => ({ type: "wd:words", shown, runs: [run], nth: 0, lines: [[10, 10 + run * 40, 100, 20]], size: 20, weight: 400, href: null, ...more });
  const event = { button: 0, clientX: 20, clientY: 20, ctrlKey: false, metaKey: false, preventDefault() {}, stopPropagation() {} };
  const area = () => stage.all().find((n) => n.props.className === "absolute cursor-text");
  return {
    tab, does, told, inner, loads, laidOut, says, words, box, dispatch, area, stage,
    /** Goes to another page of the site, as with Back or the arrow, and opens this one again, where the server has what it has by then. */
    leaves: () => actAs(me, async () => { await tab.leave(); await wait(100); }),
    comesBack: async () => { tab.project.versionId = (await db.select().from(decks))[0].currentVersionId; await actAs(me, () => tab.reload()); laidOut(); await loads(); },
    press: (name: string) => does(() => (tab.button(name).props.onClick as () => void)()),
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

test("somebody else's version came first: Retry keeps the words for copying", async () => {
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
  assert.equal(await s.html(), HTML.replace("Company party", "Company ball"));
  assert.match(s.tab.text()!, /Page updated\. Copy and re-select to edit\..*Your text: At 7 pm/);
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
  assert.match(s.tab.text()!, /This text can't be edited by clicking it/);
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

test("spaces HTML does not fold are in the box as they are, and stay when the person leaves them", async () => {
  const html = HTML.replace("At 6 pm", "&emsp;At 6 pm:&nbsp;<b>288</b>"), s = await opens({ html });
  await s.click(1, "\u2003At 6 pm:\u00a0");
  assert.equal(s.box()!.props.defaultValue, "\u2003At 6 pm:\u00a0");
  await s.key("Enter");
  assert.equal(await s.versions(), 1, "nothing was changed");
  await s.click(1, "\u2003At 6 pm:\u00a0");
  await s.type("\u2003At 7 pm:\u00a0\n");
  await s.key("Enter");
  assert.equal(await s.html(), html.replace("6 pm", "7 pm"));
  assert.equal(s.told.findLast((m) => m.type === "wd:put")!.text, "\u2003At 7 pm:\u00a0", "the preview gets what is stored");
  await s.press("Undo");
  assert.equal(await s.html(), html);
  await s.click(0, "Company party");
  await s.type("\u3000 \u00a0");
  await s.key("Enter");
  assert.equal(await s.html(), html);
  assert.match(s.tab.text()!, /Nothing was changed/);
});

test("back while typing: the words are saved, and nothing is said about them when the person returns", async () => {
  const s = await opens();
  await s.click(0, "Company party");
  await s.type("Company evening");
  await s.leaves();
  assert.equal(await s.html(), HTML.replace("Company party", "Company evening"));
  await s.comesBack();
  assert.doesNotMatch(s.tab.text()!, /Your text|Not saved/);
  assert.equal([...s.tab.local.items.keys()].join(), "", "nothing is kept that is stored");
});

/** Runs while the database answers nobody; `letGo` lets it answer again. */
async function withoutAnswers(run: (letGo: () => Promise<void>) => Promise<void>) {
  let open = () => {};
  const held = db.transaction(() => new Promise<void>((r) => { open = r; }));
  const letGo = async () => { open(); await held; await wait(200); };
  try { await run(letGo); } finally { await letGo(); await db.update(decks).set({ lockedBy: null, lockedUntil: null }); }
}
/** The studio gives up waiting after `ms` instead of 15 seconds. */
async function impatient(ms: number, run: () => Promise<void>) {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((f: () => void, after?: number, ...more: []) => real(f, after === SLOW_STEP_MS ? ms : after, ...more)) as typeof setTimeout;
  try { await run(); } finally { globalThis.setTimeout = real; }
}
const typedAndLeft = async (refused: boolean) => {
  const s = await opens();
  await s.click(0, "Company party");
  await s.type("Company evening");
  if (refused) await acquireLock("d1", "u2", { renew: false });
  return s;
};

test("gone and back before the save has its answer: the page is not read before it, and the words are not said to be missing, unless it is refused", async () => {
  for (const refused of [false, true]) {
    const s = await typedAndLeft(refused);
    await withoutAnswers(async (letGo) => {
      await actAs("u1", () => s.tab.leave());
      await s.tab.reload();
      assert.equal(s.tab.frames().length, 0, "the save may take the place of the version the preview would ask for");
      assert.match(s.tab.text()!, /Saving…/);
      await s.does(letGo);
    });
    s.laidOut();
    await s.loads();
    if (refused) assert.match(s.tab.text()!, /Bob is having the AI edit this page.*Your text: Company evening/);
    else assert.doesNotMatch(s.tab.text()!, /Your text/);
    assert.equal(await s.html(), refused ? HTML : HTML.replace("Company party", "Company evening"));
  }
});

const PUBLISH = "PUBLISH FORM";
test("Publish while a save is on its way, here or from before the person was elsewhere, waits for it: the new words, or the notice", async () => {
  for (const away of [false, true]) for (const refused of [false, true]) {
    const s = await typedAndLeft(refused), at = `${away ? "away" : "here"}, ${refused ? "refused" : "saved"}`;
    await withoutAnswers(async (letGo) => {
      if (away) { await actAs("u1", () => s.tab.leave()); await s.tab.reload(); }
      const publish = () => (s.tab.button("Publish").props.onClick as () => void)();
      await actAs("u1", () => s.tab.does(() => { publish(); publish(); }));
      assert.equal(s.tab.window(), null, at);
      assert.ok(s.tab.disabled("Publish"), `${at}: a third press does nothing`);
      assert.match(s.tab.text()!, /Saving…/, at);
      await s.does(letGo);
    });
    if (away && refused) { s.laidOut(); assert.equal(s.tab.window(), null, `${at}: the preview has not said yet what the page reads`); await s.loads(); }
    assert.equal(await s.html(), refused ? HTML : HTML.replace("Company party", "Company evening"), at);
    assert.equal(s.tab.window() !== null, !refused, at);
    assert.equal(s.tab.text()!.split(PUBLISH).length, refused ? 1 : 2, `${at}: one window`);
    if (refused) assert.match(s.tab.text()!, /Some of your text is not saved yet.*Your text: Company evening/, at);
    assert.ok(!s.tab.disabled("Publish"), at);
  }
});

test("the AI is not asked either before the save that was on its way is known to be there", async () => {
  for (const refused of [false, true]) {
    const s = await typedAndLeft(refused);
    await withoutAnswers(async (letGo) => {
      await actAs("u1", () => s.tab.leave());
      await s.tab.reload();
      await actAs("u1", async () => { await s.tab.type("Make it blue"); await s.tab.send(); });
      assert.equal(s.tab.requests.length, 0);
      await s.does(letGo);
    });
    if (refused) { s.laidOut(); await s.loads(); }
    assert.equal(s.tab.requests.length, refused ? 0 : 1);
    if (refused) assert.equal(s.tab.box(), "Make it blue");
  }
});

test("no answer at all: after the limit the notice has the words, the preview is there, and publishing goes on after Discard", async () => {
  for (const away of [false, true]) await impatient(80, async () => {
    const s = await typedAndLeft(false);
    await withoutAnswers(async () => {
      if (away) { await actAs("u1", () => s.tab.leave()); await s.tab.reload(); }
      await actAs("u1", () => s.tab.does(() => (s.tab.button("Publish").props.onClick as () => void)()));
      assert.equal(s.tab.window(), null);
      await s.tab.does(() => wait(400));
      assert.equal(s.tab.frames().length, 1);
      assert.match(s.tab.text()!, /Some of your text is not saved yet.*This could not be saved.*Your text: Company evening/);
      assert.equal(s.tab.window(), null);
      s.tab.button("Copy");
      await s.tab.does(() => (s.tab.button("Discard").props.onClick as () => void)());
      await s.tab.does(() => (s.tab.button("Publish").props.onClick as () => void)());
      assert.notEqual(s.tab.window(), null);
    });
  });
});

const row = (name: string, share: string) => `<tr><td>${name}</td><td>${share}</td></tr>`;
const table = (...rows: string[]) => `<!doctype html><html lang="en"><head><title>Party</title></head><body><h1>Share</h1><table><tbody>${rows.join("")}</tbody></table></body></html>`;
test("a row was added above meanwhile: Retry does not write the number into another row, at once as after having been away", async () => {
  for (const away of [false, true]) for (const mine of ["10%", "12%"]) {
    const s = await opens({ html: table(row("East", "10%"), row("South", mine)) });
    await s.click(4, mine);
    await s.type("25%");
    const [d] = await db.select().from(decks), theirs = table(row("North", "10%"), row("East", "10%"), row("South", mine));
    const { versionId } = await createPageVersion(d, theirs, "u2", "AI", d.currentVersionId);
    s.tab.project.versionId = versionId;
    await s.pressElsewhere();
    if (away) { await s.leaves(); await s.comesBack(); } else await s.loads();
    assert.throws(() => s.tab.button("retry"), /not on the screen/, "no doomed Retry button");
    assert.match(s.tab.text()!, /Your text: 25%/);
    assert.equal(await s.html(), theirs);
    assert.match(s.tab.text()!, /Page updated\. Copy and re-select to edit\..*Your text: 25%/);
    s.tab.button("Copy");
    await s.press("Discard");
    assert.doesNotMatch(s.tab.text()!, /Your text/);
  }
});

test("the same words stand in other rows or with other spaces by now: Retry writes nothing, at once as after having been away", async () => {
  const pre = (text: string) => HTML.replace("</body>", `<pre>${text}</pre></body>`);
  for (const [was, run, shown, theirs] of [
    [table(row("East", "10%"), row("South", "10%")), 4, "10%", table(row("East", "10%"), row("South", ""), row("", "10%"))],
    [pre("A  B"), 2, "A B", pre("A\nB")],
  ] as const) for (const away of [false, true]) {
    const s = await opens({ html: was });
    await s.click(run, shown);
    await s.type("25%");
    const [d] = await db.select().from(decks);
    s.tab.project.versionId = (await createPageVersion(d, theirs, "u2", "AI", d.currentVersionId)).versionId;
    await s.pressElsewhere();
    if (away) { await s.leaves(); await s.comesBack(); } else await s.loads();
    assert.throws(() => s.tab.button("retry"), /not on the screen/, "no doomed Retry button");
    assert.equal(await s.html(), theirs);
    assert.match(s.tab.text()!, /Page updated\. Copy and re-select to edit\..*Your text: 25%/);
    s.tab.button("Copy");
  }
});

test("another version is shown while somebody types: the words are not saved into what has that number now", async () => {
  const s = await opens({ html: table(row("East", "10%"), row("South", "10%")) });
  await s.click(4, "10%");
  await s.type("25%");
  const [d] = await db.select().from(decks), theirs = table(row("North", "10%"), row("East", "10%"), row("South", "10%"));
  s.tab.project.versionId = (await createPageVersion(d, theirs, "u2", "AI", d.currentVersionId)).versionId;
  await s.loads();
  await s.pressElsewhere();
  assert.equal(await s.html(), theirs);
  assert.match(s.tab.text()!, /Your text: 25%/);
  assert.ok(!s.box());
});

test("words not saved are there again after the person was elsewhere, with the reason, for them alone", async () => {
  const s = await opens();
  await s.click(0, "Company party");
  await s.type("Company evening");
  await acquireLock("d1", "u2", { renew: false });
  await s.pressElsewhere();
  await s.click(1, "At 6 pm");
  await s.type("At 7 pm");
  await s.leaves();
  assert.equal(await s.html(), HTML);
  await db.update(decks).set({ lockedBy: null, lockedUntil: null });
  await actAs("u2", () => s.tab.reload("u2"));
  await s.comesBack();
  assert.doesNotMatch(s.tab.text()!, /Your text/, "somebody else in this tab");
  await actAs("u1", () => s.tab.reload("u1"));
  await s.comesBack();
  assert.match(s.tab.text()!, /Bob is having the AI edit this page.*Your text: Company evening.*Your text: At 7 pm/);
  await s.press("retry");
  assert.equal(await s.html(), HTML.replace("Company party", "Company evening"));
  await s.press("Discard");
  assert.doesNotMatch(s.tab.text()!, /Your text/);
  await s.leaves();
  await s.comesBack();
  assert.doesNotMatch(s.tab.text()!, /Your text/, "dealt with once and for all");
});

test("left while a word was still being composed: it is kept and not saved half", async () => {
  const s = await opens();
  await s.click(0, "Company party");
  await s.composition("Start");
  await s.type("Company nian");
  await s.leaves();
  assert.equal(await s.html(), HTML);
  await s.comesBack();
  assert.match(s.tab.text()!, /You left before this was saved.*Your text: Company nian/);
});

test("the tab is gone in the middle of a save: words that arrived are not said to be missing, others are", async () => {
  for (const arrived of [true, false]) {
    const s = await opens();
    await s.click(0, "Company party");
    await s.type("Company evening");
    let kept = [...s.tab.local.items];
    assert.match(String(kept), /Company evening/, "kept as they are typed");
    if (arrived) await withoutAnswers(async (letGo) => {
      await actAs("u1", () => s.tab.does(() => (s.box()!.props as { onKeyDown(e: object): void }).onKeyDown({ key: "Enter", nativeEvent: {}, preventDefault() {}, stopPropagation() {} })));
      kept = [...s.tab.local.items];
      await s.does(letGo);
    });
    else await s.key("Escape");
    assert.equal(s.tab.local.items.size, 0);
    await s.leaves();
    kept.forEach(([k, v]) => s.tab.local.setItem(k, v));
    await s.comesBack();
    if (arrived) assert.doesNotMatch(s.tab.text()!, /Your text/);
    else assert.match(s.tab.text()!, /You left before this was saved.*Your text: Company evening/);
  }
});

test("with words not saved, neither the window to publish opens nor does the AI begin; the notice says why", async () => {
  const s = await opens();
  await s.click(0, "Company party");
  await s.type("Company evening");
  await acquireLock("d1", "u2", { renew: false });
  await s.pressElsewhere();
  await db.update(decks).set({ lockedBy: null, lockedUntil: null });
  await s.tab.router.refresh();
  await s.press("Publish");
  assert.equal(s.tab.window(), null);
  assert.match(s.tab.text()!, /Some of your text is not saved yet.*Your text: Company evening/);
  await s.does(() => s.tab.type("Make it blue"));
  await s.does(() => s.tab.send());
  assert.equal(s.tab.requests.length, 0);
  assert.equal(s.tab.box(), "Make it blue", "the request is back in the box");
  await s.press("Discard");
  assert.doesNotMatch(s.tab.text()!, /Some of your text is not saved yet/);
  await s.press("Publish");
  assert.notEqual(s.tab.window(), null);
});

test("Undo after a row was added above, by a colleague or by the same person in another tab, writes into no other row", async () => {
  const before = table(row("East", "10%"), row("South", "10%")), mine = table(row("East", "10%"), row("South", "25%"));
  for (const other of ["a colleague", "another tab"]) {
    const s = await opens({ html: before });
    await s.click(4, "10%");
    await s.type("25%");
    await s.key("Enter");
    assert.equal(await s.html(), mine);
    const [d] = await db.select().from(decks);
    const theirs = other === "another tab" ? mine.replace("<td>East<", "<td>North<") : table(row("North", "25%"), row("East", "25%"), row("South", "25%"));
    const { versionId } = other === "another tab" ? await savePageText("d1", "u1", { base: d.currentVersionId!, run: 1, was: "East", text: "North" }) : await createPageVersion(d, theirs, "u2", "AI", d.currentVersionId);
    s.tab.project.versionId = versionId;
    await s.press("Undo");
    assert.equal(await s.html(), theirs, other);
    assert.match(s.tab.text()!, /Your text: 10%/, `${other}: said, not lost`);
    await s.loads();
    assert.ok(s.tab.disabled("Undo"), "what was done to the page before is no step in this one");
    assert.equal(await s.html(), theirs, other);
    assert.match(s.tab.text()!, /Page updated\. Copy and re-select to edit\..*Your text: 10%/);
  }
});

test("r7-1: offline edit reopened on the same spot shows the unsaved words and keeps them when extended", async () => {
  const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
  await s.click(0, "Company party");
  await s.type("Company party first");
  await s.key("Enter");
  assert.match(s.tab.text()!, /Offline, not saved\. Retry once online/);
  assert.match(s.tab.text()!, /Your text: Company party first/);
  await s.click(0, "Company party");
  assert.equal(s.box()!.props.defaultValue, "Company party first", "reopening the same spot shows what was just typed");
  await s.type("Company party first and second");
  await s.key("Enter");
  assert.match(s.tab.text()!, /Your text: Company party first and second/);
  Object.defineProperty(globalThis, "navigator", { value: { ...COMPUTER, onLine: true }, configurable: true });
  await s.press("retry");
  assert.equal(await s.html(), HTML.replace("Company party", "Company party first and second"));
  assert.doesNotMatch(s.tab.text()!, /Your text/);
});

test("r7-2: unsaved words survive closing the tab in a new tab, for the same account only, and warn when storage is full", async () => {
  const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
  await s.click(0, "Company party");
  await s.type("Company evening");
  await s.key("Enter");
  assert.match(s.tab.text()!, /Your text: Company evening/);
  // simulate closing the tab: sessionStorage is gone, localStorage stays
  const keptLocal = [...s.tab.local.items];
  assert.ok(keptLocal.length > 0, "saved in localStorage so closing the tab keeps it");
  await s.leaves();
  s.tab.session.items.clear();
  // another account on the same computer sees nothing
  await actAs("u2", () => s.tab.reload("u2"));
  await s.comesBack();
  assert.doesNotMatch(s.tab.text()!, /Your text/, "another account cannot see it");
  // same account opens a fresh tab with online network
  Object.defineProperty(globalThis, "navigator", { value: { ...COMPUTER, onLine: true }, configurable: true });
  await actAs("u1", () => s.tab.reload("u1"));
  await s.comesBack();
  assert.match(s.tab.text()!, /Your text: Company evening/);
  await s.press("retry");
  assert.equal(await s.html(), HTML.replace("Company party", "Company evening"));
  assert.equal(s.tab.local.items.size, 0, "cleared after saving");
  // storage full warns truthfully
  Object.defineProperty(globalThis, "navigator", { value: { ...COMPUTER, onLine: false }, configurable: true });
  s.tab.local.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  await s.click(1, "At 6 pm");
  await s.type("At 8 pm");
  await s.key("Enter");
  assert.match(s.tab.text()!, /Storage full/);
});

test("r9: per-entry drafts stay visible across tabs, crash-reopen, duplicate tab; another tab's discard/save is never resurrected unless new text is typed", async () => {
  // 1. Tab 1 opens offline and types a draft -> stored under its own entry id
  const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
  await s.click(0, "Company party");
  await s.type("Tab 1 draft");
  await s.key("Enter");
  const tab1Snapshot = [...s.tab.local.items];
  assert.equal(tab1Snapshot.length, 1, "Tab 1 stored its draft");
  const [tab1Key] = tab1Snapshot[0];

  // 2. Tab 2 opens immediately (simulating crash-reopen or second tab or duplicate tab): sees Tab 1's draft right away, does not delete it
  await s.leaves();
  s.tab.session.items.clear();
  s.tab.local.items.clear();
  for (const [k, v] of tab1Snapshot) s.tab.local.setItem(k, v);
  await actAs("u1", () => s.tab.reload("u1"));
  await s.comesBack();
  assert.match(s.tab.text()!, /Your text: Tab 1 draft/, "immediately visible on reopen without 60s wait");

  // 3. Tab 2 writes its own draft on run 1 and discards ONLY Tab 2's draft -> Tab 1's draft stays untouched
  await s.click(1, "At 6 pm");
  await s.type("Tab 2 draft");
  await s.key("Enter");
  assert.equal(s.tab.local.items.size, 2, "each unsaved edit has its own storage entry");
  const discardButtons = s.tab.frames()[0].parentNode!.all().filter((n) => n.tagName === "BUTTON" && n.textContent === "Discard");
  assert.equal(discardButtons.length, 2);
  await s.does(() => (discardButtons[1].props.onClick as () => void)());
  const tab1After = s.tab.local.getItem(tab1Key);
  assert.ok(tab1After && tab1After.includes("Tab 1 draft"), `Tab 2 discarding its own entry must not clear Tab 1's entry, got: ${tab1After}`);

  // 4. Another tab deletes Tab 1's entry in localStorage (saved or discarded elsewhere):
  //    this still-open tab writing a new entry on run 1, triggering pageshow(persisted), or reloading must NOT resurrect Tab 1's entry!
  s.tab.local.removeItem(tab1Key);
  await s.click(1, "At 6 pm");
  await s.type("Tab 2 fresh");
  await s.key("Enter");
  assert.equal(s.tab.local.getItem(tab1Key), null, "next write in still-open tab must not resurrect deleted entry");
  await s.does(() => s.dispatch("pageshow", { persisted: true }));
  assert.equal(s.tab.local.getItem(tab1Key), null, "bfcache pageshow must not resurrect deleted entry");
  await s.leaves();
  assert.equal(s.tab.local.getItem(tab1Key), null, "leaving/reloading must not resurrect deleted entry");

  // 5. Typing NEW words into the same spot (after its old entry was deleted elsewhere) counts as new content and IS kept
  await s.comesBack();
  assert.doesNotMatch(s.tab.text()!, /Your text: Tab 1 draft/);
  assert.match(s.tab.text()!, /Your text: Tab 2 fresh/);
  // Reopen the still-open tab scenario: open run 1 with "Tab 2 fresh", delete it from localStorage externally, then type new text
  const tab2Key = [...s.tab.local.items.keys()][0];
  await s.click(1, "At 6 pm");
  assert.equal(s.box()!.props.defaultValue, "Tab 2 fresh");
  s.tab.local.removeItem(tab2Key);
  await s.type("Tab 2 brand new");
  await s.key("Enter");
  const valuesAfterNewText = [...s.tab.local.items.values()];
  assert.ok(valuesAfterNewText.some((v) => v.includes("Tab 2 brand new")), "new words typed into the same spot must be kept under a fresh id");
});

test("r9-ce-4: after Tab A discards a draft, Tab B opening that spot, typing new words, and pressing Escape MUST NOT resurrect the old draft (while submitting new words still keeps them)", async () => {
  const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
  await s.click(0, "Company party");
  await s.type("Old discarded draft");
  await s.key("Enter");
  const [draftKey] = [...s.tab.local.items.keys()];
  assert.ok(draftKey, "draft stored in localStorage");

  // Tab A discards the draft externally
  s.tab.local.removeItem(draftKey);
  assert.equal(s.tab.local.items.size, 0);

  // Tab B opens that spot (sees old draft in memory), types new text, then cancels with Escape
  await s.click(0, "Company party");
  assert.equal(s.box()!.props.defaultValue, "Old discarded draft");
  await s.type("Temporary typed then escaped");
  await s.key("Escape");
  assert.equal(s.tab.local.getItem(draftKey), null, "pressing Escape must not resurrect Tab A's discarded draft");
  assert.equal(s.tab.local.items.size, 0, "no temporary escaped typing or resurrected old draft left in localStorage");

  // Now Tab B opens that spot again, types genuinely new text, and submits (Enter) -> new words ARE kept
  await s.click(0, "Company party");
  await s.type("Submitted new words");
  await s.key("Enter");
  const entries = [...s.tab.local.items.values()];
  assert.ok(entries.some((v) => v.includes("Submitted new words")), "new words actually submitted must still be kept");
});

test("r9-2-item4: typing into an existing draft and reverting back to the draft's original text clears the temporary typingId so a crash leaves no leftover entry", async () => {
  const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
  await s.click(0, "Company party");
  await s.type("Original draft");
  await s.key("Enter");
  assert.equal(s.tab.local.items.size, 1);

  await s.click(0, "Company party");
  assert.equal(s.box()!.props.defaultValue, "Original draft");
  await s.type("Original draft edited");
  assert.equal(s.tab.local.items.size, 2, "live typing stored under temporary typingId");
  // User backspaces back to the draft's original text, then tab crashes (no close/blur)
  await s.type("Original draft");
  assert.equal(s.tab.local.items.size, 1, "reverting back to draft original text must remove temporary typingId immediately");
  const [only] = [...s.tab.local.items.values()];
  assert.ok(only.includes("Original draft") && !only.includes("edited"));
});

test("r9-2 mutation guards (page-editing): opening existing draft without typing writes no typingId; Enter and blur-save both clean up typingId without duplicating", async () => {
  const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
  await s.click(0, "Company party");
  await s.type("Seed draft");
  await s.key("Enter");
  assert.equal(s.tab.local.items.size, 1);

  // 1. Opening existing draft without changing text must NOT create a second typingId entry in localStorage
  await s.click(0, "Company party");
  assert.equal(s.tab.local.items.size, 1, "opening existing draft without typing leaves only the original entry");

  // 2. Typing new text and pressing Enter (close("save")) replaces old draft with new id and cleans up typingId -> still exactly 1 entry
  await s.type("Enter updated draft");
  assert.equal(s.tab.local.items.size, 2, "live typing creates temporary typingId");
  await s.key("Enter");
  assert.equal(s.tab.local.items.size, 1, "close('save') cleans up typingId and old draft, leaving only the submitted entry");
  assert.ok([...s.tab.local.items.values()][0].includes("Enter updated draft"));

  // 3. Typing new text and switching window (saveOpen on blur without document focus) cleans up typingId -> still exactly 1 entry
  await s.click(0, "Company party");
  await s.type("Blur updated draft");
  assert.equal(s.tab.local.items.size, 2, "live typing creates temporary typingId before blur");
  await s.caretGoes(null, true);
  assert.equal(s.tab.local.items.size, 1, "saveOpen() cleans up typingId so no duplicate entry remains");
  assert.ok([...s.tab.local.items.values()][0].includes("Blur updated draft"));
});

test("r9-3-ce-2b: saveOpen() uses the exact draft id returned by change(), never stealing a gone or other-tab draft with the same text, and leaves no leftover on revert", async () => {
  // Source 1: an existing gone draft on run 0 with the same text "Shared"
  {
    const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
    await s.click(0, "Company party");
    await s.type("Shared");
    await s.key("Enter");
    const [deck] = await db.select().from(decks);
    await createPageVersion(deck, HTML.replace("At 6 pm", "At 7 pm"), "u1", "other", deck.currentVersionId);
    await s.loads();
    assert.match(s.tab.text()!, /Page updated/, "existing draft is now gone");
    const goneKey = [...s.tab.local.items.keys()][0];

    // Type the same text "Shared", switch window (saveOpen), then return and revert to original text
    await s.click(0, "Company party");
    await s.type("Shared");
    await s.caretGoes(null, true);
    await s.type("Company party");
    await s.key("Enter");

    assert.equal(s.tab.local.getItem(goneKey) !== null, true, "gone draft must NOT be deleted when reverting the new edit");
    assert.equal(s.tab.local.items.size, 1, "the newly created draft must be removed on revert with no leftover");
  }

  // Source 2: another tab's active draft on run 0 with the same text "Shared"
  {
    const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
    const [deck] = await db.select().from(decks);
    const [v] = await db.select().from(deckVersions).where(eq(deckVersions.id, deck.currentVersionId!));
    const pageMark = createHash("sha256").update(v.html).digest("hex");
    await s.leaves();
    s.tab.local.items.clear();
    const ownId = "tab-own-draft";
    const otherId = "tab-other-draft";
    const ownKey = `webdeck:unsent:u1:d1:page-text:${ownId}`;
    const otherKey = `webdeck:unsent:u1:d1:page-text:${otherId}`;
    s.tab.local.setItem(ownKey, JSON.stringify({ id: ownId, version: v.id, run: 0, siblings: [0], was: "Company party", text: "Initial", why: { key: "text.offline" }, before: pageMark }));
    s.tab.local.setItem(otherKey, JSON.stringify({ id: otherId, version: v.id, run: 0, siblings: [0], was: "Company party", text: "Shared", why: { key: "text.offline" }, before: pageMark }));
    await actAs("u1", () => s.tab.reload("u1"));
    await s.comesBack();

    // Open run 0 (opens "Initial"), edit to "Shared", switch window (saveOpen), then return and revert to original text + Enter
    await s.click(0, "Company party");
    assert.equal(s.box()!.props.defaultValue, "Initial");
    await s.type("Shared");
    await s.caretGoes(null, true);
    await s.type("Company party");
    await s.key("Enter");

    assert.equal(s.tab.local.getItem(otherKey) !== null, true, "other tab's draft with same text must NOT be deleted");
    assert.equal(s.tab.local.items.size, 1, "only other tab's draft remains; newly created draft was cleaned up without leftover");
  }

  // Source 3: after saveOpen() reverts to original text, continuing to type in the same open box uses a fresh id (not the deleted one)
  {
    const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
    await s.click(0, "Company party");
    await s.type("First blur text");
    await s.caretGoes(null, true);
    assert.equal(s.tab.local.items.size, 1);
    const firstKey = [...s.tab.local.items.keys()][0];

    // Revert to original text and blur (saveOpen) -> deletes firstKey
    await s.type("Company party");
    await s.caretGoes(null, true);
    assert.equal(s.tab.local.items.size, 0, "reverting via saveOpen clears the draft");

    // Continue typing in the still-open box and submit -> must allocate a fresh id, not reuse firstKey
    await s.type("Second after revert");
    await s.key("Enter");
    assert.equal(s.tab.local.items.size, 1, "new text after revert is persisted");
    const secondKey = [...s.tab.local.items.keys()][0];
    assert.notEqual(secondKey, firstKey, "continuing to type after revert must use a fresh draft id, not the deleted id");
    assert.ok(s.tab.local.getItem(secondKey)!.includes("Second after revert"));
  }

  // Source 4: repeated saveOpen() in a fresh box rotates typingId so subsequent typing never leaves orphaned duplicates or shows false Storage Full
  {
    const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
    await s.click(0, "Company party");
    await s.type("Blur one");
    await s.caretGoes(null, true);
    assert.equal(s.tab.local.items.size, 1, "1st saveOpen keeps one draft");
    const blurOneKey = [...s.tab.local.items.keys()][0];
    await s.type("Blur two");
    assert.equal((JSON.parse(s.tab.local.getItem(blurOneKey)!) as { text: string }).text, "Blur one", "typing after saveOpen must not overwrite the saved draft in place");
    await s.caretGoes(null, true);
    assert.equal(s.tab.local.items.size, 1, "2nd saveOpen must not leave an orphaned duplicate entry");
    await s.type("Blur three");
    const texts = [...s.tab.local.items.values()].map((v) => (JSON.parse(v) as { text: string }).text);
    assert.ok(texts.includes("Blur three"), `latest typing must be preserved after repeated saveOpen, got: ${JSON.stringify(texts)}`);
    assert.equal(s.tab.local.items.size, 2, `only 2nd blur draft and 3rd typing draft should exist (no orphaned duplicate), got: ${JSON.stringify(texts)}`);
    assert.ok(!texts.includes("Blur one"), `1st blur draft must not be left orphaned, got: ${JSON.stringify(texts)}`);
    assert.doesNotMatch(s.tab.text()!, /storage is full/i, "must not show false Storage Full after repeated saveOpen");
  }
});

test("r8-2 & r8-4: two tabs editing different or same spots never auto-write, give truthful notice without Retry, and clear notice after pasting", async () => {
  const s = await opens();
  await s.click(1, "At 6 pm");
  await s.type("At 8 pm");
  // Tab A edits a different spot (run 0) by hand before Tab B saves
  const [d] = await db.select().from(decks);
  const { versionId } = await savePageText("d1", "u1", { base: d.currentVersionId!, run: 0, was: "Company party", text: "Spring gala" });
  s.tab.project.versionId = versionId;
  await s.key("Enter");
  await s.loads();
  // Must NOT auto-write onto the changed page
  assert.equal(await s.html(), HTML.replace("Company party", "Spring gala"), "stale edit not auto-written");
  assert.match(s.tab.text()!, /Page updated\. Copy and re-select to edit\./, "truthful notice (not 'these words changed')");
  assert.doesNotMatch(s.tab.text()!, /These words were just changed/);
  assert.match(s.tab.text()!, /Your text: At 8 pm/);
  assert.throws(() => s.tab.button("retry"), /not on the screen/, "no doomed Retry button");
  await s.press("Copy");
  s.tab.button("Discard");
  // User pastes "At 8 pm" onto run 1 and saves -> both edits kept, old notice disappears automatically
  await s.click(1, "At 6 pm");
  await s.type("At 8 pm");
  await s.key("Enter");
  assert.equal(await s.html(), HTML.replace("Company party", "Spring gala").replace("At 6 pm", "At 8 pm"));
  assert.doesNotMatch(s.tab.text()!, /Your text: At 8 pm/);

  // Now both tabs edit the same spot (run 0): must refuse, not overwrite, no Retry button, clear after copying & pasting
  await s.click(0, "Spring gala");
  await s.type("Summer gala");
  const [d2] = await db.select().from(decks);
  const { versionId: v2 } = await savePageText("d1", "u1", { base: d2.currentVersionId!, run: 0, was: "Spring gala", text: "Autumn gala" });
  s.tab.project.versionId = v2;
  await s.key("Enter");
  await s.loads();
  assert.equal(await s.html(), HTML.replace("Company party", "Autumn gala").replace("At 6 pm", "At 8 pm"), "other tab's text preserved");
  assert.match(s.tab.text()!, /Page updated\. Copy and re-select to edit\./);
  assert.match(s.tab.text()!, /Your text: Summer gala/);
  assert.throws(() => s.tab.button("retry"), /not on the screen/, "no doomed Retry button");
  await s.press("Copy");
  await s.click(0, "Autumn gala");
  await s.type("Summer gala");
  await s.key("Enter");
  assert.equal(await s.html(), HTML.replace("Company party", "Summer gala").replace("At 6 pm", "At 8 pm"));
  assert.doesNotMatch(s.tab.text()!, /Your text: Summer gala/);
});

test("r8 counterexamples (CE-1 AI->byHand, CE-2 restore->byHand, CE-3 nested card, CE-6 offline bringBack): stale edits never write back", async () => {
  // CE-1: v1 -> v2(AI) -> v3(by-hand) -> Tab A on v1 must never write Q1 Revenue into Q2 report
  {
    const s = await opens({ html: `<!doctype html><html lang="en"><body><h1>Q1 Report</h1><p>Revenue: $10M</p></body></html>` });
    const [d] = await db.select().from(decks);
    const v2 = await createPageVersion(d, `<!doctype html><html lang="en"><body><h1>Q2 Report</h1><p>Revenue: $10M</p></body></html>`, "u2", "AI", d.currentVersionId);
    const v3 = await savePageText("d1", "u2", { base: v2.versionId, run: 0, was: "Q2 Report", text: "Q2 Final Report" });
    s.tab.project.versionId = v3.versionId;
    await s.click(1, "Revenue: $10M");
    await s.type("Revenue: $11M");
    await s.key("Enter");
    await s.loads();
    assert.ok(!(await s.html()).includes("Revenue: $11M"), "CE-1: must not write across AI -> byHand");
    assert.throws(() => s.tab.button("retry"), /not on the screen/);
  }

  // CE-2: v1 -> v2(AI) -> v3(restore v1) -> v4(by-hand) -> Tab A on v2 must never write into restored page
  {
    const v1Html = `<!doctype html><html lang="en"><body><h1>Draft A</h1><p>Budget: $500</p></body></html>`;
    const s = await opens({ html: v1Html });
    const [d0] = await db.select().from(decks);
    const v1Id = d0.currentVersionId!;
    const v2 = await createPageVersion(d0, `<!doctype html><html lang="en"><body><h1>Draft B</h1><p>Budget: $500</p></body></html>`, "u2", "AI", v1Id);
    s.tab.project.versionId = v2.versionId;
    await s.loads();
    const restored = (await actAs("u2", () => restorePageVersion("d1", v1Id))).value!;
    assert.ok(restored.ok);
    const [d3] = await db.select().from(decks);
    const v4 = await savePageText("d1", "u2", { base: d3.currentVersionId!, run: 0, was: "Draft A", text: "Draft A2" });
    s.tab.project.versionId = v4.versionId;
    await s.click(1, "Budget: $500");
    await s.type("Budget: $999");
    await s.key("Enter");
    await s.loads();
    assert.ok(!(await s.html()).includes("Budget: $999"), "CE-2: must not write across restore -> byHand");
    assert.throws(() => s.tab.button("retry"), /not on the screen/);
  }

  // CE-3: nested repeating card outer label renamed (East -> West) -> editing inner 10% -> 15% must never write back
  {
    const cardsHtml = `<!doctype html><html lang="en"><body><div class="cards"><div class="card"><div class="head"><span>East</span><span>Q1</span></div><div class="body"><p>Metric:</p><p>10%</p></div></div><div class="card"><div class="head"><span>South</span><span>Q2</span></div><div class="body"><p>Total:</p><p>20%</p></div></div></div></body></html>`;
    const s = await opens({ html: cardsHtml });
    const [d] = await db.select().from(decks);
    const v2 = await savePageText("d1", "u2", { base: d.currentVersionId!, run: 0, was: "East", text: "West" });
    s.tab.project.versionId = v2.versionId;
    await s.click(3, "10%");
    await s.type("15%");
    await s.key("Enter");
    await s.loads();
    assert.ok(!(await s.html()).includes("15%"), "CE-3: must not write into renamed card");
    assert.throws(() => s.tab.button("retry"), /not on the screen/);
  }

  // CE-6: offline draft brought back after tab close onto a page changed by hand -> no Retry button, never writes back
  {
    const s = await opens({ device: { ...COMPUTER, onLine: false } as typeof COMPUTER });
    await s.click(0, "Company party");
    await s.type("Offline Title");
    await s.key("Enter");
    await s.leaves();
    s.tab.session.items.clear();
    const [d] = await db.select().from(decks);
    await savePageText("d1", "u2", { base: d.currentVersionId!, run: 1, was: "At 6 pm", text: "At 7 pm" });
    Object.defineProperty(globalThis, "navigator", { value: { ...COMPUTER, onLine: true }, configurable: true });
    await actAs("u1", () => s.tab.reload("u1"));
    await s.comesBack();
    assert.ok(!(await s.html()).includes("Offline Title"), "CE-6: brought-back draft never auto-writes");
    assert.match(s.tab.text()!, /Page updated\. Copy and re-select to edit\./);
    assert.match(s.tab.text()!, /Your text: Offline Title/);
    assert.throws(() => s.tab.button("retry"), /not on the screen/, "CE-6: no doomed Retry button");
  }
});

test("r7-4(5): in-page jump link does not jump while editing, and still works when editing is off", () => {
  const listeners = new Map<string, ((e: Record<string, unknown>) => void)[]>();
  const posted: unknown[] = [];
  let dispatched = 0;
  const link = {
    nodeType: 1, tagName: "A",
    childNodes: [{ nodeType: 3, data: "View schedule" }],
    getAttribute: (n: string) => (n === "href" ? "#schedule" : n === "data-wd-text" ? "0" : null),
    closest: (sel: string) => (sel === "a[href]" ? link : null),
    dispatchEvent: () => { dispatched++; return true; },
  };
  const studio = { postMessage: (m: unknown) => posted.push(m) };
  const ctx = {
    parent: { parent: studio },
    location: { href: "http://localhost:3000/doc/abc", hash: "", pathname: "/doc/abc", search: "" },
    URL,
    scrollX: 0, scrollY: 0,
    scrollTo: () => {}, scrollBy: () => {},
    PointerEvent: class { constructor(public type: string, public init: object) {} },
    MouseEvent: class { constructor(public type: string, public init: object) {} },
    getComputedStyle: () => ({ lineHeight: "20px", fontSize: "16px", fontWeight: "400" }),
    document: {
      elementFromPoint: () => link,
      createRange: () => ({ selectNodeContents() {}, getClientRects: () => [{ left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 }] }),
      querySelectorAll: () => [],
    },
    addEventListener: (t: string, fn: (e: Record<string, unknown>) => void) => listeners.set(t, [...(listeners.get(t) ?? []), fn]),
    setTimeout, clearTimeout,
  };
  vm.runInNewContext(EDIT_RUNTIME, ctx);
  const send = (data: object) => listeners.get("message")!.forEach((fn) => fn({ source: studio, data }));
  // Editing ON: direct click on #schedule link must preventDefault, and wd:press with edit:true must not dispatch click
  send({ type: "wd:edit", on: true });
  let prevented = false;
  listeners.get("click")!.forEach((fn) => fn({ isTrusted: true, target: link, clientX: 10, clientY: 10, ctrlKey: false, metaKey: false, preventDefault: () => { prevented = true; } }));
  assert.equal(prevented, true, "direct click on in-page # link does not jump while editing");
  send({ type: "wd:press", x: 10, y: 10, edit: true });
  assert.equal(dispatched, 0, "wd:press while editing does not trigger in-page # link");
  // Editing OFF: direct click on #schedule link works normally
  send({ type: "wd:edit", on: false });
  prevented = false;
  listeners.get("click")!.forEach((fn) => fn({ isTrusted: true, target: link, clientX: 10, clientY: 10, ctrlKey: false, metaKey: false, preventDefault: () => { prevented = true; } }));
  assert.equal(prevented, false, "in-page # link works normally when editing is off");
});
