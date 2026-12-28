// Words typed in the preview are never lost to the page being built again under them, and "Saved" is said only of what is
// saved. The real studio, its preview and the editing in it, with the real actions and database; the frame is a stand-in
// with one block, in which only the events of a browser are played.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import { openTab } from "./test-studio";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { decks, members, orgs, users } from "./db/schema";
import { pastePlain } from "./slides/plain-text";

const deck = (title: string, terms = "Thirty days") => `# ${title}\n\nFirst words\n\n---\n\n## Terms\n\n${terms}\n`;

before(async () => {
  await migrated();
  await db.insert(users).values({ id: "u1", email: "u1@example.com", name: "u1" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values({ orgId: "org", userId: "u1", role: "admin" });
});

type Handler = (e: object) => void;
type Tab = Awaited<ReturnType<typeof openTab>>;

/** What a loaded page of the preview does, with the title as its one block; `mark`: one of the slides' own marks behind the title. */
function pageOf(title: string, source: string, mark = "") {
  const on = new Map<string, Handler[]>(), overAll = new Map<string, Handler[]>(), start = source.indexOf(title);
  const hear = (all: typeof on) => (type: string, f: Handler) => void all.set(type, [...(all.get(type) ?? []), f]);
  const el = (): object => ({ appendChild: (child: object) => child, addEventListener() {}, contains: () => false, style: {}, classList: { add() {}, remove() {}, toggle() {} } });
  const words = { nodeType: 3, textContent: title }, at = { wdAt: `${start}:${start + title.length + mark.length}` };
  const chip = { nodeType: 1, tagName: "SPAN", textContent: "what it shows", childNodes: [], getAttribute: (name: string) => (name === "data-wd-raw" ? mark : null) };
  const block: Record<string, unknown> = { nodeType: 1, tagName: "H1", dataset: at, childNodes: mark ? [words, chip] : [words], isContentEditable: true, isConnected: true, removeAttribute() {}, closest: (s: string) => (s.includes("data-wd-at") ? block : null) };
  const document = { ...el(), URL: "about:srcdoc", activeElement: null as object | null, head: el(), body: el(), documentElement: { classList: { remove() {}, toggle() {} } }, fonts: { addEventListener() {} }, createElement: el, getElementById: () => null, querySelectorAll: (s: string) => (s === "[data-wd-at]" ? [block] : []), addEventListener: hear(on) };
  const win = { document, webdeck: { mode: "present", index: 1, total: 2, go() {}, unfit: () => [] }, addEventListener: hear(overAll), requestAnimationFrame() {}, getSelection: () => null };
  const say = (type: string, more: object = {}) => on.get(type)?.forEach((f) => f({ target: block, relatedTarget: null, ...more }));
  return {
    win, document,
    /** A finger comes down on the title; the caret is there only when it has gone up. */
    touched: () => overAll.get("pointerdown")!.forEach((f) => f({ target: block, pointerType: "touch" })),
    enter: () => { document.activeElement = block; say("focusin"); },
    leave: () => { document.activeElement = null; say("focusout"); },
    puts: (text: string) => { words.textContent = text; say("input", { inputType: "insertText", isComposing: false }); },
    composes: (text: string) => { say("compositionstart"); words.textContent = text; say("input", { inputType: "insertCompositionText", isComposing: true }); },
    composed: () => say("compositionend"),
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let close = async () => {};
const DATA = { values: { q1: { key: "q1", label: "Days", value: 45, unit: "" } }, charts: {} };
async function opens(search = "", markdown = deck("Oak")) {
  await close();
  await db.delete(decks);
  await db.insert(decks).values({ id: "d1", orgId: "org", ownerId: "u1", kind: "slides", title: "Q", lang: "en", theme: "vault", markdown, visibility: "org" });
  const tab: Tab = await openTab("slides", { markdown, data: DATA }, { search });
  close = async () => { await tab.leave(); for (const end = Date.now() + 2000; tab.session.items.size && Date.now() < end;) await wait(20); };
  return tab;
}
/** A colleague saves, and the studio reads the page again. */
const colleague = async (tab: Tab, markdown: string) => {
  await db.update(decks).set({ markdown, updatedAt: new Date() }).where(eq(decks.id, "d1"));
  Object.assign(tab.project, { markdown, changedAt: new Date().toISOString() });
  await tab.does(() => tab.router.refresh());
};
/** Somebody at the slide view of the studio, with the caret in the title. */
async function typing(source = deck("Oak"), title = "Oak") {
  const tab = await opens("", source);
  await tab.view("Slides");
  await tab.does(() => wait(170));
  const shown = () => tab.frames().find((f) => f.props.title === "preview")!;
  /** The browser has loaded the frame that came last. */
  const loads = (title: string, source: string) => { const page = pageOf(title, source), f = tab.frames().at(-1)!; Object.assign(f, { contentWindow: page.win, contentDocument: page.document }); return tab.does(() => f.heard.get("webdeck:boot")!.forEach((g) => g({}))).then(() => page); };
  const page = await loads(title, source);
  await tab.does(page.enter);
  const loaded = shown().props.srcDoc;
  return { tab, page, loads, stays: () => shown().props.srcDoc === loaded, frames: () => tab.frames().length };
}
const at = (name: string, run: () => Promise<void>) => test(name, async () => { await actAs("u1", run); });
const saved = async () => (await db.select().from(decks).where(eq(decks.id, "d1")))[0].markdown;
const says = async (tab: Tab, state: string) => { for (const end = Date.now() + 4000; tab.state() !== state;) { assert.ok(Date.now() < end, `it says "${tab.state()}", not "${state}"`); await tab.does(() => wait(30)); } };

at("a letter typed as the page of the letter before it is ready does not take the page away", async () => {
  const { tab, page, stays } = await typing();
  await tab.does(() => page.puts("Oak t"));
  await tab.does(() => page.puts("Oak ta"));
  // the page of "Oak ta" is handed over and the next letter comes, before React has drawn either
  await tab.does(async () => { await wait(160); page.puts("Oak tab"); });
  assert.ok(stays(), "the page was loaded again under the caret");
  await tab.does(() => page.puts("Oak table"));
  await says(tab, "Saved");
  assert.ok(stays());
  assert.equal(await saved(), deck("Oak table"));
});

at("a colleague's words wait for the end of the typing, and both are saved", async () => {
  const { tab, page, loads, stays, frames } = await typing();
  await tab.does(() => page.puts("Oak t"));
  await says(tab, "Saved");
  await colleague(tab, deck("Oak t", "Sixty days"));
  await tab.does(() => wait(200));
  assert.ok(stays() && frames() === 1, "the page was loaded again under the caret");
  await tab.does(() => page.puts("Oak table"));
  await says(tab, "Saved");
  assert.equal(await saved(), deck("Oak table", "Sixty days"));
  await tab.does(page.leave);
  await tab.does(() => wait(200));
  await loads("Oak table", deck("Oak table", "Sixty days"));
  assert.ok(!stays() && frames() === 1, "the colleague's words are shown once nobody types");
});

at("what an input method composes is not called saved", async () => {
  const { tab, page } = await typing();
  await tab.does(() => page.puts("Oak t"));
  await says(tab, "Saved");
  await tab.does(() => page.composes("Oak tzhi"));
  assert.equal(tab.state(), "Not saved yet");
  await tab.does(() => { page.puts("Oak t纸"); page.composed(); });
  await says(tab, "Saved");
  assert.equal(await saved(), deck("Oak t纸"));
});

at("a letter in the box goes on top of a colleague's words that came before the box was drawn again", async () => {
  const tab = await opens("?tab=text");
  const box = tab.slideBox(), drawn = box.props.onChange!;
  await colleague(tab, deck("Oak", "Sixty days"));
  await tab.does(() => drawn({ target: Object.assign(box, { value: "# Oak table\n\nFirst words", selectionStart: 11 }), nativeEvent: { inputType: "insertText", data: "e", isComposing: false } }));
  await says(tab, "Saved");
  assert.equal(await saved(), deck("Oak table", "Sixty days"));
});

at("the page of the letters before the last is not loaded when the person leaves right after that one", async () => {
  const { tab, page, stays, frames } = await typing();
  await tab.does(() => page.puts("Oak tab"));
  await tab.does(() => { page.puts("Oak table"); page.leave(); });
  assert.ok(stays() && frames() === 1, "the page without the last letters was loaded");
});

for (const [how, begins] of [["the caret", "enter"], ["a finger", "touched"]] as const) at(`a page that is ready just after ${how} came into the text does not take it away`, async () => {
  const { tab, page, loads, stays, frames } = await typing();
  await tab.does(page.leave);
  await colleague(tab, deck("Oak", "Sixty days"));
  await tab.does(() => wait(200));
  assert.equal(frames(), 2, "a page with the colleague's words is on its way");
  await tab.does(page[begins]);
  await loads("Oak", deck("Oak", "Sixty days"));
  assert.ok(stays(), "the page was taken away");
  await tab.does(page.enter);
  await tab.does(() => page.puts("Oak table"));
  await says(tab, "Saved");
  assert.equal(await saved(), deck("Oak table", "Sixty days"));
});

at("a colleague changed the slide of the title too, further down: what is typed stays in the title", async () => {
  const long = (title: string, last: string) => deck(title).replace("First words", `First words\n\n${last}`);
  const { tab, page } = await typing(long("Oak", "Last words"));
  await colleague(tab, long("Oak", "Other words"));
  await tab.does(() => page.puts("Oak t"));
  await tab.does(() => page.puts("Oak table"));
  await says(tab, "Saved");
  assert.equal(await saved(), long("Oak table", "Other words"));
});

for (const [answer, title] of [["Use mine", "Oak table"], ["Use the latest", "Birch"]] as const) at(`a colleague put another title there while it is typed on: the person is asked, and "${answer}" does that`, async () => {
  const { tab, page } = await typing();
  await colleague(tab, deck("Birch", "Sixty days"));
  await tab.does(() => page.puts("Oak t"));
  await tab.does(() => page.puts("Oak table"));
  await says(tab, "Not saved yet");
  assert.equal(await saved(), deck("Birch", "Sixty days"), "theirs is not saved over");
  await tab.does(() => wait(1200));
  assert.equal(await saved(), deck("Birch", "Sixty days"), "nor by the next save");
  await tab.press(answer);
  await says(tab, "Saved");
  assert.equal(await saved(), deck(title, "Sixty days"));
});

at("after \"Use the latest\" the page shows the colleague's words, also in a browser that leaves the caret in the text", async () => {
  const { tab, page, loads, stays, frames } = await typing();
  await colleague(tab, deck("Birch", "Sixty days"));
  await tab.does(() => page.puts("Oak table"));
  await says(tab, "Not saved yet");
  await tab.does(() => wait(1200));
  assert.ok(stays() && frames() === 1, "the page goes before the person has said anything");
  await tab.press("Use the latest");
  await says(tab, "Saved");
  await tab.does(() => wait(200));
  assert.equal(frames(), 2, "the words that were not kept still stand there");
  await loads("Birch", deck("Birch", "Sixty days"));
  assert.ok(!stays() && frames() === 1);
});

at("the page is loaded again before the person is asked: they are asked then, and theirs is not saved over", async () => {
  const { tab, page } = await typing();
  await colleague(tab, deck("Birch", "Sixty days"));
  await tab.does(() => page.puts("Oak table"));
  await tab.reload();
  await tab.does(() => wait(1200));
  assert.equal(await saved(), deck("Birch", "Sixty days"));
  await tab.press("Use mine");
  await says(tab, "Saved");
  assert.equal(await saved(), deck("Oak table", "Sixty days"));
});

at("another place is changed by both while the person is still asked about the first: the answer is about both", async () => {
  const { tab, page } = await typing();
  await colleague(tab, deck("Birch", "Quite another matter"));
  await tab.does(() => page.puts("Oak table"));
  await says(tab, "Not saved yet");
  await tab.does(() => tab.preview().onSource(deck("Oak table", "Thirty days net"), "typing", deck("Oak table")));
  await tab.does(() => wait(1200));
  assert.equal(await saved(), deck("Birch", "Quite another matter"));
  await tab.press("Use mine");
  await says(tab, "Saved");
  assert.equal(await saved(), deck("Oak table", "Thirty days net"));
});

/** The text panel's box, drawn with the text there is now; its handlers are kept, as a browser may call them before it is drawn again. */
function boxOf(tab: Tab) {
  const el = tab.slideBox(), { onChange, onCompositionStart, onCompositionEnd } = el.props as Record<string, (e: object) => void>;
  const has = (value: string) => Object.assign(el, { value, selectionStart: value.length, selectionEnd: value.length });
  return {
    puts: (value: string, inputType = "insertText") => onChange({ target: has(value), nativeEvent: { inputType, data: null, isComposing: inputType === "insertCompositionText" } }),
    begins: () => onCompositionStart({ currentTarget: el }),
    ends: (value: string) => onCompositionEnd({ currentTarget: has(value) }),
  };
}
const THEIRS = deck("Birch").replace("First words", "Other words");

at("the box is emptied and written anew with an input method while a colleague's slide comes: the person is asked, and theirs is not saved over", async () => {
  const tab = await opens("?tab=text");
  await tab.does(() => boxOf(tab).puts("", "deleteContentBackward"));
  await tab.does(() => boxOf(tab).begins());
  await tab.does(() => boxOf(tab).puts("ni hao", "insertCompositionText"));
  await colleague(tab, THEIRS);
  await tab.does(() => boxOf(tab).ends("你好"));
  await tab.does(() => wait(1200));
  assert.equal(await saved(), THEIRS);
  await tab.press("Use mine");
  await says(tab, "Saved");
  assert.equal(await saved(), deck("Oak").replace("# Oak\n\nFirst words", "你好"));
});

for (const [how, before, value, inputType] of [
  ["typed in an emptied box", "", "N", "insertText"],
  ["pasted into an emptied box", "", "New words", "insertFromPaste"],
  ["left when one of the slides in the box is taken out", "# Oak\n\nFirst words\n\n---\n\nSecond", "Second", "deleteContentBackward"],
]) at(`what is ${how} just as a colleague's slide comes is not saved over theirs`, async () => {
  const tab = await opens("?tab=text");
  await tab.does(() => boxOf(tab).puts(before, before ? "insertFromPaste" : "deleteContentBackward"));
  if (before) await says(tab, "Saved");
  const drawn = boxOf(tab), now = (await saved()).replace("# Oak\n\nFirst words", "# Birch\n\nOther words");
  await colleague(tab, now);
  await tab.does(() => drawn.puts(value, inputType));
  await tab.does(() => wait(1200));
  assert.equal(await saved(), now);
  assert.equal(tab.state(), "Not saved yet");
});

at("an emptied box shows a colleague's slide when it comes, and typing goes on in that", async () => {
  const tab = await opens("?tab=text");
  await tab.does(() => boxOf(tab).puts("", "deleteContentBackward"));
  await colleague(tab, THEIRS);
  assert.equal(tab.slideBox().props.value, "# Birch\n\nOther words");
  await tab.does(() => boxOf(tab).puts("# Birch\n\nOther words, new"));
  await says(tab, "Saved");
  assert.equal(await saved(), THEIRS.replace("Other words", "Other words, new"));
});

at("a colleague writes the edited line once more under a new heading: the person is asked, and it is not changed there", async () => {
  const terms = (lines: string) => `# Terms\n\n${lines}\n\nEnd\n`;
  const was = terms("- One year\n- One year"), theirs = terms("- Two years\n- One year\n\nNew device\n\n- One year");
  const tab = await opens("", was);
  await colleague(tab, theirs);
  await tab.does(() => tab.preview().onSource(terms("- One year\n- One year, at your door"), "typing", was));
  await tab.does(() => wait(1200));
  assert.equal(await saved(), theirs);
  assert.equal(tab.state(), "Not saved yet");
});

at("typing goes on while \"Use the latest\" is on its way: the colleague's slide just chosen is not saved over", async () => {
  const { tab, page } = await typing();
  await colleague(tab, THEIRS);
  await tab.does(() => page.puts("Oak t"));
  await tab.does(() => wait(1200));
  await tab.does(async () => {
    (tab.attr("Use the latest", "onClick") as (e: object) => void)({});
    // the answer is read, and the server has not said anything yet
    for (let i = 0; i < 20; i++) await Promise.resolve();
    page.puts("Oak table");
  });
  await tab.does(() => wait(1300));
  assert.equal(await saved(), THEIRS);
  await tab.press("Use the latest");
  await says(tab, "Saved");
  assert.equal(await saved(), THEIRS);
});

at("a letter typed before the page has taken in an undo: nobody else was there, so nobody is asked, and the letter is saved", async () => {
  const { tab, page } = await typing();
  await tab.does(() => page.puts("Oak table"));
  await says(tab, "Saved");
  await tab.does(() => { tab.preview().undo(); page.puts("Oak tables"); page.puts("Oak tables!"); });
  await says(tab, "Saved");
  assert.equal(await saved(), deck("Oaks!"));
});

at("somebody else's words come after an undo the page has not taken in: the person is asked, and theirs stay", async () => {
  const { tab, page } = await typing();
  await tab.does(() => page.puts("Oak table"));
  await says(tab, "Saved");
  await tab.does(() => { tab.preview().undo(); });
  await colleague(tab, deck("Oak table", "Sixty days"));
  await tab.does(() => page.puts("Oak tables"));
  await tab.does(() => wait(1200));
  assert.equal(tab.state(), "Not saved yet");
  assert.match(await saved(), /Sixty days/);
});

at("a number that could not be saved does not count once no slide has it", async () => {
  const tab = await opens("?tab=data", `${deck("Oak")}\n---\n\n## Price\n\nFor {{v:q1}} days\n`);
  await tab.pick("Price");
  const field = () => tab.field("Days");
  await tab.does(() => field().props.onChange!({ target: { value: "6o" } }));
  await tab.does(() => (field().props.onBlur as () => void)());
  assert.equal(tab.state(), "Not saved yet");
  assert.ok(await tab.leaving(), "the browser asks before the tab is closed");
  await tab.press("Advanced");
  tab.replies.push(true);
  await tab.press("Delete slide");
  await says(tab, "Saved");
  assert.ok(!(await tab.leaving()), "the browser still asks");
  await tab.press("Undo");
  await says(tab, "Not saved yet");
});

at("a page that goes while an input method composes in it leaves nothing that is called not saved", async () => {
  const { tab, page, loads } = await typing();
  await tab.does(() => page.puts("Oak t"));
  await says(tab, "Saved");
  await tab.does(() => page.composes("Oak tzhi"));
  assert.equal(tab.state(), "Not saved yet");
  // Safari leaves the caret where it is when a button is pressed
  await tab.view("Web page");
  await tab.view("Slides");
  await loads("Oak t", deck("Oak t"));
  assert.equal(tab.state(), "Saved");
});

at("another line of the slide is changed in the preview, saved and opened again, time after time: pasted signs neither grow nor change", async () => {
  const kept = "&#91;[待补充: 名字]]\n\n&#123;{src: 表.xlsx}}\n\nhttps://example.com/?a=1&amp;amp;b=2";
  const slide = (first: string, last: string) => `${first}\n\n${kept}\n\n${last}\n`;
  const pasted = pastePlain("", 0, 0, "Oak\n[[待补充: 名字]]\n{{src: 表.xlsx}}\nhttps://example.com/?a=1&amp;b=2\nElm")!.text;
  assert.equal(`${pasted}\n`, slide("Oak", "Elm"));
  let first = "Oak", last = "Elm";
  for (let round = 1; round <= 4; round++) {
    for (const line of ["first", "last"] as const) {
      const old = line === "first" ? first : last;
      const { tab, page } = await typing(slide(first, last), old);
      await tab.does(() => page.puts(`${old} ${round}`));
      if (line === "first") first += ` ${round}`; else last += ` ${round}`;
      await says(tab, "Saved");
      assert.equal(await saved(), slide(first, last), `round ${round}, the ${line} line`);
    }
  }
});

for (const mark of ["[[待补充: 名字]]", "{{src: 表.xlsx}}", "{{v:q1}}"]) at(`words are typed beside ${mark}, and the same is typed as words: the mark is saved as it was, the words as words`, async () => {
  const source = deck(`Oak ${mark}`), tab = await opens("", source);
  await tab.view("Slides");
  await tab.does(() => wait(170));
  const f = tab.frames().at(-1)!, page = pageOf("Oak ", source, mark);
  Object.assign(f, { contentWindow: page.win, contentDocument: page.document });
  await tab.does(() => f.heard.get("webdeck:boot")!.forEach((g) => g({})));
  await tab.does(page.enter);
  for (const [typed, written] of [["Oak tree ", "Oak tree "], [`Oak ${mark} `, `Oak ${mark.startsWith("[") ? "&#91;\\[待补充: 名字\\]\\]" : `&#123;${mark.slice(1)}`} `]]) {
    await tab.does(() => page.puts(typed));
    await says(tab, "Saved");
    assert.equal(await saved(), deck(`${written}${mark}`));
  }
});
