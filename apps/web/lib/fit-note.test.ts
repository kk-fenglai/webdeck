// What the studio says of slides that do not fit. The sentences are agreed word for word.
import { openTab } from "./test-studio";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { FitNote, PdfNote } from "@/components/studio/fit-note";
import type { Unfit } from "@/components/deck-preview";
import type { Lang } from "./i18n/core";

const line = (text: string) => ({ what: "line" as const, text }), picture = { what: "picture" as const }, chart = { what: "chart" as const };
const shown = async (slides: Unfit[], lang: Lang) => {
  const went: number[] = [];
  const tab = await openTab("slides", {}, { lang, screen: async () => createElement(FitNote, { slides, onGo: (i: number) => void went.push(i) }) });
  return { ...tab, went };
};

const SAID: [string, Unfit, string, string][] = [
  ["too long", { slide: 3, below: line("HX-250 黄铜"), wide: null }, "第 3 页放不下：放映时从「HX-250 黄铜」这一行起要往下滚才看得到，PDF 会接到下一页。", 'Slide 3 does not fit. When presenting, everything from "HX-250 黄铜" on is reached by scrolling, and the PDF continues on another page.'],
  ["too long from a picture on", { slide: 3, below: picture, wide: null }, "第 3 页放不下：放映时从图片起要往下滚才看得到，PDF 会接到下一页。", "Slide 3 does not fit. When presenting, everything from the picture on is reached by scrolling, and the PDF continues on another page."],
  ["too long from a chart on", { slide: 3, below: chart, wide: null }, "第 3 页放不下：放映时从图表起要往下滚才看得到，PDF 会接到下一页。", "Slide 3 does not fit. When presenting, everything from the chart on is reached by scrolling, and the PDF continues on another page."],
  ["too wide", { slide: 4, below: null, wide: "const a" }, "第 4 页太宽：放映时和 PDF 里，「const a」的左右两边都会被切掉。请改短，或分成几行。", 'Slide 4 is too wide. When presenting and in the PDF, "const a" is cut off at the sides. Shorten it or break it into lines.'],
  ["too wide and too long", { slide: 5, below: line("{n} B"), wide: "const a" }, "第 5 页太宽，也太长：放映时「const a」的左右两边会被切掉，从「{n} B」这一行起要往下滚才看得到。PDF 里同样会切掉左右两边，放不下的接到下一页。请把太宽的内容改短，或分成几行。",
    'Slide 5 is too wide and too long. When presenting, "const a" is cut off at the sides, and everything from "{n} B" on is reached by scrolling. The PDF cuts off the same sides and continues on another page. Shorten the wide part or break it into lines.'],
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

for (const [slides, zh, en] of [
  [[3], "PDF 已导出。第 3 页放不下，接着印到了下一页。", "PDF exported. Slide 3 did not fit and continues on the next page."],
  [[3, 5], "PDF 已导出。第 3、5 页放不下，接着印到了下一页。", "PDF exported. Slides 3 and 5 did not fit and continue on the next page."],
  [[3, 5, 8], "PDF 已导出。第 3、5、8 页放不下，接着印到了下一页。", "PDF exported. Slides 3, 5 and 8 did not fit and continue on the next page."],
  [[1, 2, 3, 5, 8, 9], "PDF 已导出。有 6 页放不下，接着印到了下一页。", "PDF exported. 6 slides did not fit and continue on the next page."],
] as const) for (const [lang, sentence, close] of [["zh", zh, "关闭"], ["en", en, "Close"]] as const) {
  test(`after an export with ${slides.length} slides that went on, in ${lang}`, async () => {
    let closed = 0;
    const tab = await openTab("slides", {}, { lang, screen: async () => createElement(PdfNote, { slides: [...slides], onClose: () => void closed++ }) });
    assert.equal(tab.text(), sentence + close);
    await tab.press(close);
    assert.equal(closed, 1);
  });
}
