// What the home page says beside its box about the two kinds it makes, before one is chosen or sent. The box is the
// real one, in the tab of ./test-studio, where nothing is laid out.
import { openTab } from "./test-studio";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { Composer } from "@/components/home/composer";
import { NewProjectButton, NewProjectDialog } from "@/components/shell/new-project";

type El = { tagName: string; textContent: string; parentNode: El | null; props: Record<string, unknown>; all: () => El[] };

const SAYS = {
  zh: {
    幻灯片: "适合讲给人听：讲课、汇报、介绍产品。一页一页放映，也能导出 PDF。",
    自由页面: "适合发出去让人自己看：活动介绍、社团介绍、问卷。一整张网页，往下滑着看。",
  },
  en: {
    Slides: "Best for presenting: lessons, reports, product pitches. Shown slide by slide, with PDF export.",
    "Free page": "Best for sending out to read: event pages, club pages, surveys. One long page that scrolls.",
  },
};

for (const lang of ["zh", "en"] as const) test(`${lang}: the home page says what each kind is good for, both at once, whichever is chosen, and the new-project window says the same`, async () => {
  let root!: El;
  const tab = await openTab("slides", {}, { lang, screen: async () => createElement("div", { ref: (el: unknown) => { if (el) root = el as El; } },
    createElement(Composer, { userId: "u1", space: "s", ai: "ok", brand: {}, defaultTheme: "vault" }), createElement(NewProjectButton, null, "New"), createElement(NewProjectDialog, { space: "s" })) });
  const outOfSight = (n: El | null): boolean => !!n && (/\b(invisible|hidden|sr-only)\b/.test(String(n.props.className ?? "")) || n.props.hidden === true || outOfSight(n.parentNode));
  /** Each kind's button with the words it is described by, as a screen reader reads them. */
  const described = () => root.all().filter((n) => n.tagName === "BUTTON" && n.props["aria-pressed"] !== undefined).map((button) => {
    const notes = root.all().filter((n) => n.props.id !== undefined && n.props.id === button.props["aria-describedby"]);
    assert.ok(notes.length <= 1, "an id stands once");
    return { name: button.textContent, chosen: button.props["aria-pressed"], note: notes[0]?.textContent, seen: !!notes[0] && !outOfSight(notes[0]) };
  });
  const [slides, page] = Object.entries(SAYS[lang]).map(([name, note]) => ({ name, note, seen: true }));
  assert.deepEqual(described(), [{ ...slides, chosen: true }, { ...page, chosen: false }]);
  await tab.press(page.name);
  assert.deepEqual(described(), [{ ...slides, chosen: false }, { ...page, chosen: true }]);
  await tab.press("New");
  assert.deepEqual(described().slice(2).map(({ name, note }) => ({ name, note })), [slides, page].map(({ name, note }) => ({ name, note })));
  await tab.leave();
});
