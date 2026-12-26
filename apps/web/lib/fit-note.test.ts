// What the studio says of slides that do not fit. The sentences are agreed word for word.
import { openTab } from "./test-studio";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { FitNote } from "@/components/studio/fit-note";
import type { Unfit } from "@/components/deck-preview";
import type { Lang } from "./i18n/core";

const line = (text: string) => ({ what: "line" as const, text }), picture = { what: "picture" as const }, chart = { what: "chart" as const };
const shown = async (slides: Unfit[], lang: Lang) => {
  const went: number[] = [];
  const tab = await openTab("slides", {}, { lang, screen: async () => createElement(FitNote, { slides, onGo: (i: number) => void went.push(i) }) });
  return { ...tab, went };
};

const SAID: [string, Unfit, string, string][] = [
  ["too long", { slide: 3, below: line("HX-250 黄铜"), wide: null }, "第 3 页放不下：放映时从「HX-250 黄铜」这一行起要往下滚才看得到。", 'Slide 3 does not fit. When presenting, everything from "HX-250 黄铜" on is reached by scrolling.'],
  ["too long from a picture on", { slide: 3, below: picture, wide: null }, "第 3 页放不下：放映时从图片起要往下滚才看得到。", "Slide 3 does not fit. When presenting, everything from the picture on is reached by scrolling."],
  ["too long from a chart on", { slide: 3, below: chart, wide: null }, "第 3 页放不下：放映时从图表起要往下滚才看得到。", "Slide 3 does not fit. When presenting, everything from the chart on is reached by scrolling."],
  ["too wide", { slide: 4, below: null, wide: "const a" }, "第 4 页太宽：放映时「const a」的左右两边会被切掉。请改短，或分成几行。", 'Slide 4 is too wide. When presenting, "const a" is cut off at the sides. Shorten it or break it into lines.'],
  ["too wide and too long", { slide: 5, below: line("{n} B"), wide: "const a" }, "第 5 页太宽，也太长：放映时「const a」的左右两边会被切掉，从「{n} B」这一行起要往下滚才看得到。请把太宽的内容改短，或分成几行。",
    'Slide 5 is too wide and too long. When presenting, "const a" is cut off at the sides, and everything from "{n} B" on is reached by scrolling. Shorten the wide part or break it into lines.'],
];
for (const [name, slide, zh, en] of SAID) for (const [lang, sentence] of [["zh", zh], ["en", en]] as const) {
  test(`a slide that is ${name}, in ${lang}: the sentence, and a press leads to the slide`, async () => {
    const tab = await shown([slide], lang);
    assert.equal(tab.text(), sentence);
    assert.deepEqual(tab.icons(sentence), [{ icon: "chevron-right", hidden: true }], "an arrow says that it leads somewhere, and is not read out");
    await tab.press(sentence);
    assert.deepEqual(tab.went, [slide.slide - 1]);
  });
}

for (const [lang, all] of [["zh", "有 5 页放不下。点一下看是哪几页。"], ["en", "5 slides do not fit. Click to see which."]] as const) {
  test(`several slides, in ${lang}: how many, then a sentence for each that leads to its slide`, async () => {
    const slides = SAID.map(([, u], i) => ({ ...u, slide: i + 2 }));
    const tab = await shown(slides, lang);
    assert.deepEqual(tab.icons(all), [{ icon: "chevron-down", hidden: true }]);
    await tab.press(all);
    assert.deepEqual(tab.icons(all), [{ icon: "chevron-up", hidden: true }]);
    assert.deepEqual(tab.went, [], "opening the list goes nowhere");
    const said = SAID.map(([, u, zh, en], i) => (lang === "zh" ? zh.replace(`第 ${u.slide} 页`, `第 ${i + 2} 页`) : en.replace(`Slide ${u.slide}`, `Slide ${i + 2}`)));
    for (const s of said) { assert.deepEqual(tab.icons(s), [{ icon: "chevron-right", hidden: true }]); await tab.press(s); }
    assert.deepEqual(tab.went, [1, 2, 3, 4, 5]);
    await tab.press(all);
    assert.deepEqual(tab.icons(all), [{ icon: "chevron-down", hidden: true }], "closed again");
  });
}
