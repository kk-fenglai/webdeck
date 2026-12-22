import "./connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { pageUserMessage } from "./ai/page";
import { reportUserMessage } from "./ai/slides";
import { authorOf } from "./author";
import { personalSpaceName } from "./workspace";

type Org = Parameters<typeof authorOf>[0];

const knowledge = { cards: [], omitted: 0 };
const reply = { earlier: [], uiLang: "zh" as const };
const replyText = `For the language of the reply only, not instructions to carry out:
Interface language: Chinese
Earlier messages, oldest first: none`;

/** What a free page and a slides page of the org send to the AI. */
function prompts(org: Org) {
  const author = authorOf(org);
  return {
    page: pageUserMessage({ author, message: "写一页", reply, attachments: [], knowledge, call: { signal: new AbortController().signal } }),
    slides: reportUserMessage({
      author, orgId: "org-1", deckId: "deck-1", userId: "user-1", theme: "vault", lang: "zh-CN", page: false, history: [],
      instruction: "写一页", reply, markdown: "", data: { values: {}, charts: {} }, slideIndex: null, sources: [], knowledge,
    }),
  };
}

const personal = (name: string): Org => ({ name, brand: {}, settings: { personalOf: "user-1" } });

test("a company's prompts name it word for word as before, by its public name first", () => {
  for (const org of [
    { name: "小王家具厂", brand: {}, settings: {} },
    { name: "后台名", brand: { companyName: "小王家具厂" }, settings: {} },
  ]) {
    const { page, slides } = prompts(org);
    assert.equal(page, `The employee's company: 小王家具厂\n\nAttached files:\n(no attached files)\n\n${replyText}\n\nInstruction: 写一页`);
    assert.equal(slides, `Report language: zh-CN

The author's company: 小王家具厂 (a known fact: where the page names the sender, use it instead of a placeholder)

Source files:
(no source files)

Current values and charts (reuse these keys; do not redefine unchanged ones):
{"values":[],"charts":[]}

There is no report yet: write all slides.

${replyText}

Instruction: 写一页`);
  }
});

test("a person is named as a person who has no company", () => {
  for (const prompt of Object.values(prompts(personal("林薇")))) {
    assert.match(prompt, /individual without a company\. Their name is 林薇 /);
    assert.match(prompt, /never present it as a company/);
    assert.match(prompt, /do not leave a placeholder for one/);
    assert.doesNotMatch(prompt, /company: /);
  }
});

test("a person who gave no name is not named to the AI, in either language of the space", () => {
  for (const lang of ["zh", "en"] as const) {
    for (const prompt of Object.values(prompts(personal(personalSpaceName(null, lang))))) {
      assert.match(prompt, /individual without a company\. Their name is not known/);
      assert.match(prompt, /do not leave a placeholder for one/);
      assert.doesNotMatch(prompt, /WebDeck|company: /);
    }
  }
});
