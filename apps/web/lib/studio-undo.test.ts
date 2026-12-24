// Undo in the slides studio gives back the text from before the person's own last step, wherever it was made and wherever
// the key is pressed, and never touches what the AI or somebody else wrote. The real studio in the tab of ./test-studio,
// the real actions and database; only the browser's own undo of the box is played, as it was measured in Chromium.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import { openTab } from "./test-studio";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { decks, members, orgs, users } from "./db/schema";
import { markOf } from "./slides/draft";

const [A, B, C] = ["# Kitchens\n\nFirst words", "## Cabinets\n\n- Oak", "## Terms\n\nThirty days"];
const deck = (...slides: string[]) => `${slides.join("\n\n---\n\n")}\n`;
const TWO = "## Pasted one\n\nalpha\n\n---\n\n## Pasted two\n\nbeta";

before(async () => {
  await migrated();
  await db.insert(users).values(["u1", "u2"].map((id) => ({ id, email: `${id}@example.com`, name: id })));
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values(["u1", "u2"].map((userId) => ({ orgId: "org", userId, role: "admin" as const })));
});

/** Somebody at the studio. `box` keeps an undo of its own that knows nothing of what the studio puts into the box: over a text it did not make, it puts the old one behind it. */
async function sits(lang: "en" | "zh" = "en") {
  await db.delete(decks);
  await db.insert(decks).values({ id: "d1", orgId: "org", ownerId: "u1", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: deck(A, B, C), visibility: "org" });
  const tab = await openTab("slides", { markdown: deck(A, B, C) }, { search: "?tab=text", lang });
  let back: { was: string; is: string }[] = [], forth: typeof back = [];
  const value = () => tab.slideBox().props.value as string;
  const puts = (text: string, inputType: string, data: string | null = null) => tab.does(() => {
    const box = Object.assign(tab.slideBox(), { value: text, selectionStart: text.length });
    tab.focus(box);
    box.props.onChange!({ target: box, currentTarget: box, nativeEvent: { inputType, data, isComposing: false } });
  });
  const inBox = async (key: string, shiftKey = false) => {
    let taken = false;
    await tab.does(() => {
      const box = Object.assign(tab.slideBox(), { value: value() });
      tab.focus(box);
      (box.props.onKeyDown as (e: object) => void)?.({ key, ctrlKey: true, metaKey: false, altKey: false, shiftKey, target: box, currentTarget: box, nativeEvent: { isComposing: false }, preventDefault() { taken = true; } });
    });
    if (taken) return;
    const [from, to] = shiftKey ? [forth, back] : [back, forth], step = from.pop();
    if (!step) return;
    to.push(step);
    const [is, was] = shiftKey ? [step.was, step.is] : [step.is, step.was];
    await puts(value() === is ? was : value() + was, shiftKey ? "historyRedo" : "historyUndo");
  };
  const makes = async (text: string, inputType: string, data: string | null = null) => { back.push({ was: value(), is: text }); forth = []; await puts(text, inputType, data); };
  Object.assign(document, { queryCommandEnabled: (c: string) => (c === "undo" ? back : forth).length > 0 });
  return {
    tab, value,
    paste: (text: string) => makes(text, "insertFromPaste"),
    types: (text: string) => makes(text, "insertText", text.at(-1)!),
    /** Another studio's text in the box, which the browser's undo survives. */
    leaves: () => tab.does(() => { const box = tab.slideBox(); tab.focus(null); box.props.onBlur && (box.props.onBlur as (e: object) => void)({ target: box, currentTarget: box }); }),
    undo: () => inBox("z"), redo: () => inBox("z", true),
    undoOutside: () => tab.key({ key: "z", ctrlKey: true }), redoOutside: () => tab.key({ key: "z", ctrlKey: true, shiftKey: true }),
    inPreview: (from: string, to: string) => tab.does(() => { const p = tab.preview(); p.onSource(p.source.replace(from, to)); }),
    pause: () => tab.does(() => new Promise((r) => setTimeout(r, 1050))),
    /** What the studio shows of all slides. */
    slides: () => tab.preview().source,
    saved: async () => (await db.select().from(decks).where(eq(decks.id, "d1")))[0].markdown,
    /** The AI is asked for something and writes `markdown`. */
    ai: async (markdown: string) => {
      tab.answers.push({ events: [{ event: "turn", data: { messageId: "m" } }, { event: "reply", data: { text: "ok" } }, { event: "done", data: { markdown, mark: markOf(markdown), data: { values: {}, charts: {} }, notices: [] } }] });
      await tab.press("AI");
      await tab.type("change it");
      // the turn first waits for the save, then writes on the server
      const wrote = db.update(decks).set({ markdown, updatedAt: new Date() }).where(eq(decks.id, "d1"));
      await tab.send();
      await wrote;
      await tab.press("Advanced");
    },
    /** Somebody else changes the slides on the server; the studio hears of it with its next save or reading. */
    colleague: async (markdown: string) => {
      const changedAt = new Date();
      await db.update(decks).set({ markdown, updatedAt: changedAt }).where(eq(decks.id, "d1"));
      Object.assign(tab.project, { markdown, changedAt: changedAt.toISOString() });
      await tab.does(() => tab.router.refresh());
    },
  };
}
type Studio = Awaited<ReturnType<typeof sits>>;
const at = (name: string, run: (s: Studio) => Promise<void>) => test(name, async () => { await actAs("u1", async () => run(await sits())); });

at("a paste, undone outside the box and again in it: no two texts are put together", async (s) => {
  await s.paste("# Kitchens\n\nBoxed");
  await s.leaves();
  await s.undoOutside();
  await s.undo();
  assert.deepEqual([s.value(), s.slides()], [A, deck(A, B, C)]);
});

at("a paste, then words changed in the preview: undo in the box takes back those words, then the paste", async (s) => {
  await s.paste("# Kitchens\n\nBoxed");
  await s.pause();
  await s.inPreview("# Kitchens", "# Kitchens too");
  await s.undo();
  assert.equal(s.value(), "# Kitchens\n\nBoxed");
  await s.undo();
  assert.deepEqual([s.value(), s.slides()], [A, deck(A, B, C)]);
});

at("a paste of two slides is one step, also after the box was left", async (s) => {
  await s.paste(TWO);
  await s.leaves();
  await s.undo();
  assert.deepEqual([s.value(), s.slides()], [A, deck(A, B, C)]);
  await s.redo();
  assert.equal(s.slides(), deck(TWO, B, C));
});

at("a paste right after typing is a step of its own", async (s) => {
  await s.types(`${A}!`);
  await s.paste("# Pasted");
  await s.types("# Pasted!");
  await s.leaves();
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) { await s.undoOutside(); seen.push(s.value()); }
  assert.deepEqual(seen, ["# Pasted", `${A}!`, A, A]);
});

for (const where of ["in the box", "outside it"]) at(`the AI wrote another slide: undo ${where} takes back the person's own step and leaves the AI's`, async (s) => {
  await s.paste("# Mine");
  await s.pause();
  await s.pause();
  await s.ai(deck("# Mine", "## By the AI", C));
  await (where === "in the box" ? s.undo() : s.undoOutside());
  assert.equal(s.slides(), deck(A, "## By the AI", C));
  await (where === "in the box" ? s.redo() : s.redoOutside());
  assert.equal(s.slides(), deck("# Mine", "## By the AI", C));
});

at("the AI wrote the same slide: undo does not take it back", async (s) => {
  await s.paste("# Mine");
  await s.pause();
  await s.pause();
  await s.ai(deck("# By the AI", B, C));
  await s.undo();
  await s.undoOutside();
  assert.equal(s.slides(), deck("# By the AI", B, C));
});

at("somebody else changed the same slide: undo leaves theirs, in the box too", async (s) => {
  await s.paste("# Mine");
  await s.pause();
  await s.pause();
  await s.colleague(deck("# Theirs", B, C));
  assert.equal(s.value(), "# Theirs");
  await s.undoOutside();
  assert.equal(s.slides(), deck("# Theirs", B, C));
  await s.undo();
  assert.deepEqual([s.value(), s.slides()], ["# Theirs", deck("# Theirs", B, C)]);
});
