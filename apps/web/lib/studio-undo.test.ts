// Undo in the slides studio gives back the text from before the person's own last step, wherever it was made and wherever
// the key is pressed, and never touches what the AI or somebody else wrote. The real studio in the tab of ./test-studio,
// the real actions and database; only the browser's own undo of the box is played, as it was measured in Chromium.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import { openTab } from "./test-studio";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { asc, eq } from "drizzle-orm";
import { db } from "./db";
import { decks, deckVersions, members, orgs, users } from "./db/schema";
import { markOf } from "./slides/draft";
import { saveTurn } from "./slides/store";
import { reportSlides } from "./slides/turn";

const [A, B, C] = ["# Kitchens\n\nFirst words", "## Cabinets\n\n- Oak", "## Terms\n\nThirty days"];
const deck = (...slides: string[]) => `${slides.join("\n\n---\n\n")}\n`;
const TWO = "## Pasted one\n\nalpha\n\n---\n\n## Pasted two\n\nbeta";

before(async () => {
  await migrated();
  await db.insert(users).values(["u1", "u2"].map((id) => ({ id, email: `${id}@example.com`, name: id })));
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values(["u1", "u2"].map((userId) => ({ orgId: "org", userId, role: "admin" as const })));
});

/** Closes the studio of before and waits for what it still saves: every studio here has the same slides. */
let close = async () => {};

/** Somebody at the studio. `box` keeps an undo of its own that knows nothing of what the studio puts into the box: over a text it did not make, it puts the old one behind it. */
async function sits(lang: "en" | "zh" = "en") {
  await close();
  await db.delete(decks);
  await db.insert(decks).values({ id: "d1", orgId: "org", ownerId: "u1", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: deck(A, B, C), visibility: "org" });
  // version 1 is the text the studio opens with
  const [org] = await db.select().from(orgs);
  const turn = async (slides: string[]) => saveTurn({ deck: (await db.select().from(decks))[0], org, userId: "u1", instruction: "change it", slideIndex: null, slides, values: [], charts: [], reply: "ok", lang: null, noticeLang: "en", rejected: [], userText: "" });
  await turn([A, B, C]);
  const tab = await openTab("slides", { markdown: deck(A, B, C) }, { search: "?tab=text", lang });
  close = async () => { await tab.leave(); for (const end = Date.now() + 2000; tab.session.items.size && Date.now() < end;) await new Promise((r) => setTimeout(r, 20)); };
  const back: { was: string; is: string }[] = [];
  let forth: typeof back = [];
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
  /** Waits until the AI's turn, or going back to a version, is over: nothing can be undone before. */
  const done = async () => { for (const end = Date.now() + 5000; /^(The AI is writing|AI 正在写|Restoring a version|正在回退)/.test(String(tab.attr(lang === "en" ? "Undo" : "撤销", "title")));) { assert.ok(Date.now() < end, "it is not done"); await tab.does(() => new Promise((r) => setTimeout(r, 40))); } };
  Object.assign(document, { queryCommandEnabled: (c: string) => (c === "undo" ? back : forth).length > 0 });
  return {
    tab, value,
    paste: (text: string) => makes(text, "insertFromPaste"),
    types: (text: string) => makes(text, "insertText", text.at(-1)!),
    /** The browser's menu was asked, and the browser put a text of its own into the box. */
    menu: (way: "historyUndo" | "historyRedo", text: string) => puts(text, way),
    /** Another studio's text in the box, which the browser's undo survives. */
    leaves: () => tab.does(() => { const box = tab.slideBox(); tab.focus(null); (box.props.onBlur as ((e: object) => void) | undefined)?.({ target: box, currentTarget: box }); }),
    undo: () => inBox("z"), redo: () => inBox("z", true),
    undoOutside: () => tab.key({ key: "z", ctrlKey: true }), redoOutside: () => tab.key({ key: "z", ctrlKey: true, shiftKey: true }),
    inPreview: (from: string, to: string) => tab.does(() => { const p = tab.preview(); p.onSource(p.source.replace(from, to), "typing", p.source); }),
    pause: () => tab.does(() => new Promise((r) => setTimeout(r, 1050))),
    /** What the preview shows of all slides, once it has caught up. */
    slides: async () => { await tab.does(() => new Promise((r) => setTimeout(r, 170))); return tab.preview().source; },
    stored: (markdown: string) => tab.does(async () => { for (const end = Date.now() + 5000; (await db.select().from(decks).where(eq(decks.id, "d1")))[0].markdown !== markdown;) { assert.ok(Date.now() < end, "it is not saved"); await new Promise((r) => setTimeout(r, 40)); } }),
    saved: async () => (await db.select().from(decks).where(eq(decks.id, "d1")))[0].markdown,
    /** The AI is asked for something and writes `markdown`. */
    ai: async (markdown: string) => {
      tab.answers.push(async () => {
        const saved = await turn(reportSlides(markdown));
        return { events: [{ event: "turn", data: { messageId: "m" } }, { event: "reply", data: { text: "ok" } }, { event: "done", data: { ...saved, mark: markOf(saved.markdown) } }] };
      });
      await tab.press("AI");
      await tab.type(lang === "en" ? "change it" : "改一下");
      await tab.send();
      await done();
      await tab.press(lang === "en" ? "Advanced" : "高级");
    },
    /** The version list's button for going back to version `n`. */
    restores: async (n: number) => {
      const row = (version: number) => ({ id: `v${version}`, version, note: "x", at: "2026-12-23T00:00:00.000Z", published: false });
      tab.project.versions = [row(n)];
      await tab.does(() => tab.router.refresh());
      tab.replies.push(true);
      await tab.press(lang === "en" ? "More" : "更多");
      await tab.press(lang === "en" ? "Versions" : "版本");
      await tab.press(lang === "en" ? "Restore this version" : "回退到这版");
      await done();
    },
    picks: tab.pick,
    composes: (text: string) => tab.does(() => { const box = Object.assign(tab.slideBox(), { selectionStart: value().length, selectionEnd: value().length }), e = { target: box, currentTarget: box, nativeEvent: { inputType: "insertCompositionText", isComposing: true } }; tab.focus(box); (box.props.onCompositionStart as (e: object) => void)(e); Object.assign(box, { value: text }); box.props.onChange!(e); }),
    composed: (text: string) => tab.does(() => { const box = Object.assign(tab.slideBox(), { value: text, selectionStart: text.length }); (box.props.onCompositionEnd as (e: object) => void)({ target: box, currentTarget: box }); }),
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
  assert.deepEqual([s.value(), await s.slides()], [A, deck(A, B, C)]);
});

at("a paste, then words changed in the preview: undo in the box takes back those words, then the paste", async (s) => {
  await s.paste("# Kitchens\n\nBoxed");
  await s.pause();
  await s.inPreview("# Kitchens", "# Kitchens too");
  await s.undo();
  assert.equal(s.value(), "# Kitchens\n\nBoxed");
  await s.undo();
  assert.deepEqual([s.value(), await s.slides()], [A, deck(A, B, C)]);
});

at("a paste of two slides is one step, also after the box was left", async (s) => {
  await s.paste(TWO);
  await s.leaves();
  await s.undo();
  assert.deepEqual([s.value(), await s.slides()], [A, deck(A, B, C)]);
  await s.redo();
  assert.equal(await s.slides(), deck(TWO, B, C));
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
  await s.ai(deck("# Mine", "## By the AI", C));
  await (where === "in the box" ? s.undo() : s.undoOutside());
  assert.equal(await s.slides(), deck(A, "## By the AI", C));
  await (where === "in the box" ? s.redo() : s.redoOutside());
  assert.equal(await s.slides(), deck("# Mine", "## By the AI", C));
});

at("the AI wrote the same slide: undo does not take it back", async (s) => {
  await s.paste("# Mine");
  await s.ai(deck("# By the AI", B, C));
  await s.undo();
  await s.undoOutside();
  assert.equal(await s.slides(), deck("# By the AI", B, C));
});

at("somebody else changed the same slide: undo leaves theirs, in the box too", async (s) => {
  await s.paste("# Mine");
  await s.stored(deck("# Mine", B, C));
  await s.colleague(deck("# Theirs", B, C));
  assert.equal(s.value(), "# Theirs");
  await s.undoOutside();
  assert.equal(await s.slides(), deck("# Theirs", B, C));
  await s.undo();
  assert.deepEqual([s.value(), await s.slides()], ["# Theirs", deck("# Theirs", B, C)]);
});

/** The version list, without who and when. */
const versions = async () => (await db.select().from(deckVersions).where(eq(deckVersions.deckId, "d1")).orderBy(asc(deckVersions.version))).map((v) => ({ version: v.version, markdown: v.markdown, note: v.note }));
const SAID = {
  en: { none: "Nothing to undo.", redo: "Nothing to redo.", ai: /^The AI has changed the same slide since, so your earlier changes can't be undone\. .*More → Versions\.$/, other: "The same slide has been changed elsewhere since, so your earlier changes can't be undone.", restore: /^Restoring an earlier version replaced the same slide, so .* can't be undone\./ },
  zh: { none: "没有可以撤销的修改。", redo: "没有可以重做的修改。", ai: /^AI 后来改过同一页，你之前的修改不能再撤销。.*「更多 → 版本」。$/, other: "同一页后来在别处改过，你之前的修改不能再撤销。", restore: /^回退到旧版本时换掉了同一页，你之前的修改不能再撤销。/ },
};
for (const lang of ["en", "zh"] as const) {
  const said = SAID[lang], [undo, redo] = lang === "en" ? ["Undo", "Redo"] : ["撤销", "重做"];
  test(`${lang}: with nothing to undo the button is grey, can still be pressed, and a screen reader is told why; the key says the same`, async () => { await actAs("u1", async () => {
    const s = await sits(lang), { tab } = s;
    assert.deepEqual([tab.attr(undo, "aria-disabled"), tab.attr(undo, "title"), tab.disabled(undo), tab.said()], [true, said.none, false, ""]);
    await tab.press(undo);
    assert.equal(tab.said(), said.none);
    await tab.press(redo);
    assert.equal(tab.said(), said.redo);
    await s.paste("# Mine");
    assert.deepEqual([tab.attr(undo, "aria-disabled"), tab.said()], [false, ""], "gone with the next change");
    await tab.press(undo);
    assert.deepEqual([s.value(), tab.said(), tab.attr(redo, "aria-disabled")], [A, "", false]);
    for (const key of [s.undo, s.undoOutside]) { await key(); assert.equal(tab.said(), said.none); await tab.press(lang === "en" ? "Close" : "关闭"); assert.equal(tab.said(), ""); }
  }); });

  test(`${lang}: what the AI, somebody else or an earlier version put in the same place is named`, async () => { await actAs("u1", async () => {
    let s = await sits(lang);
    await s.paste("# Mine");
    await s.ai(deck("# By the AI", B, C));
    await s.undo();
    assert.match(s.tab.said(), said.ai);
    s = await sits(lang);
    await s.paste("# Mine");
    await s.stored(deck("# Mine", B, C));
    await s.colleague(deck("# Theirs", B, C));
    await s.undoOutside();
    assert.equal(s.tab.said(), said.other);
    s = await sits(lang);
    await s.paste("# Mine");
    await s.restores(1);
    assert.equal(await s.slides(), deck(A, B, C));
    await s.undo();
    assert.match(s.tab.said(), said.restore);
    assert.equal(await s.slides(), deck(A, B, C));
  }); });
}

at("whatever is said over the preview stands below the undo buttons, so they stay under the pointer", async (s) => {
  const row = ["Undo", "Redo", "Slides", "Web page"];
  assert.deepEqual(s.tab.overPreview(), row);
  await s.paste("# Mine");
  await s.restores(1);
  await s.undoOutside();
  const over = s.tab.overPreview();
  assert.deepEqual(over.slice(0, 4), row);
  assert.deepEqual(["Restoring an earlier version replaced", "Restored version 1."].map((text) => over.slice(4).some((n) => n.startsWith(text))), [true, true], over.join("\n"));
  await s.tab.press("AI");
  await s.tab.type("change it");
  await s.tab.send();
  assert.deepEqual([s.tab.overPreview().slice(0, 4), s.tab.overPreview().length > 4], [row, true], "how the AI's turn goes, too");
});

at("the step is on another slide: one key goes there and takes it back, in the box and the page list too", async (s) => {
  await s.picks("Cabinets");
  await s.paste("## Mine");
  await s.picks("Terms");
  assert.equal(s.value(), C);
  await s.undoOutside();
  assert.deepEqual([s.value(), s.tab.picked(), await s.slides()], [B, "Cabinets", deck(A, B, C)]);
  assert.deepEqual([s.tab.preview().current, s.tab.preview().reveal?.slide], [1, 1], "the preview is sent to that slide");
  await s.picks("Kitchens");
  await s.redo();
  assert.deepEqual([s.value(), s.tab.picked()], ["## Mine", "Mine"]);
  assert.deepEqual([s.tab.preview().current, s.tab.preview().reveal?.slide], [1, 1]);
});

at("the AI wrote one of two slides the person changed: undo goes to the other one and does not ask", async (s) => {
  await s.paste("# Mine");
  await s.picks("Cabinets");
  await s.paste("## Mine too");
  await s.ai(deck("# Mine", "## By the AI", C));
  await s.undo();
  assert.deepEqual([s.value(), s.tab.said(), await s.slides()], [A, "", deck(A, "## By the AI", C)]);
  await s.undo();
  assert.match(s.tab.said(), SAID.en.ai);
});

at("the versions kept before the AI and before going back stay as they are, whatever is undone and redone", async (s) => {
  await s.paste("# Mine");
  await s.ai(deck("# Mine", "## By the AI", C));
  await s.paste("# Mine again");
  await s.restores(1);
  await s.stored(deck(A, B, C));
  const kept = await versions();
  assert.deepEqual(kept.filter((v) => v.note?.startsWith("kept:")).map((v) => v.markdown), [deck("# Mine", B, C), deck("# Mine again", "## By the AI", C)]);
  for (const key of [s.undo, s.undo, s.redo, s.undoOutside, s.redoOutside, s.undo]) await key();
  await s.pause();
  assert.deepEqual(await versions(), kept);
});

at("after a reload: nothing to undo, and the words stay", async (s) => {
  await s.paste("# Mine");
  await s.stored(deck("# Mine", B, C));
  Object.assign(s.tab.project, { markdown: deck("# Mine", B, C), changedAt: new Date().toISOString() });
  await s.tab.reload();
  await s.undo();
  assert.deepEqual([s.value(), s.tab.said()], ["# Mine", SAID.en.none]);
});

at("a reload before the text was saved: this browser has it, and undo does not take it away", async (s) => {
  await s.paste("# Mine");
  const { session, leave, comeBack } = s.tab, kept = [...session.items];
  await leave();
  for (const [key, text] of kept) session.setItem(key, text);
  await comeBack();
  assert.equal(s.value(), "# Mine");
  await s.undo();
  assert.deepEqual([s.value(), s.tab.said()], ["# Mine", SAID.en.none]);
});

at("undo and redo from the browser's menu: the studio's own step, not what the browser puts in the box", async (s) => {
  await s.paste("# Mine");
  await s.menu("historyUndo", `# Mine${A}`);
  assert.deepEqual([s.value(), await s.slides()], [A, deck(A, B, C)]);
  await s.menu("historyRedo", A + A);
  assert.deepEqual([s.value(), await s.slides()], ["# Mine", deck("# Mine", B, C)]);
});

at("a box that was emptied: undo brings its text back, and only then goes on", async (s) => {
  await s.paste("# Mine");
  await s.types("");
  assert.equal(s.value(), "");
  await s.undo();
  assert.equal(s.value(), "# Mine");
  await s.undo();
  assert.equal(s.value(), A);
  await s.types("");
  await s.types("x");
  await s.undo();
  assert.equal(s.value(), A);
});

at("while an input method composes, undo takes back only what is being composed", async (s) => {
  await s.types(`${A}!`);
  await s.pause();
  await s.composes(`${A}!ni'h`);
  assert.equal(s.value(), `${A}!ni'h`);
  await s.tab.press("Undo");
  assert.equal(s.value(), `${A}!`);
  await s.composed(`${A}!`);
  await s.composes(`${A}!nihao`);
  await s.composed(`${A}!你好`);
  await s.undo();
  assert.equal(s.value(), `${A}!`, "a word put in is one step");
  await s.undo();
  assert.equal(s.value(), A);
});

at("while the AI writes, nothing is undone, and it says why", async (s) => {
  await s.paste("# Mine");
  await s.tab.press("AI");
  await s.tab.type("change it");
  await s.tab.send();
  assert.equal(s.tab.attr("Undo", "aria-disabled"), true);
  await s.undoOutside();
  assert.equal(s.tab.said(), "The AI is writing. You can undo and redo once it's done.");
});
