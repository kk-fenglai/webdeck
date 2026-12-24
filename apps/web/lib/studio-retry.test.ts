// "Retry" under a request about one slide changes that slide or asks first: its number may stand for another slide by
// now. The real studio, in the tab of ./test-studio.
import { openTab, type Tab } from "./test-studio";
import test from "node:test";
import assert from "node:assert/strict";

const slides = (...titles: string[]) => `${titles.map((t) => `# ${t}`).join("\n\n---\n\n")}\n`;
const FAILED = { events: [{ event: "turn", data: { messageId: "m1" } }, { event: "error", data: { message: { code: "ai.unavailable" } } }] };
const old = { id: "m1", role: "user" as const, content: "改短一点", slideIndex: 1, attachments: [] };

/** The slides were changed in another window, and this one has read them. */
const changed = (tab: Tab, markdown: string) => tab.does(() => { tab.project.markdown = markdown; tab.project.changedAt = "2026-12-23T01:00:00.000Z"; tab.router.refresh(); });
async function failedOnTwo() {
  const tab = await openTab("slides", { markdown: slides("封面", "价格", "交期") });
  await tab.press("2价格");
  await tab.type("改短一点");
  tab.answers.push(FAILED);
  await tab.send();
  assert.equal(tab.requests[0].slideIndex, 1);
  return tab;
}

test("nothing changed: it is sent again at once, for the same slide", async () => {
  const tab = await failedOnTwo();
  await tab.press("retry");
  assert.deepEqual([tab.asked, tab.requests.length, tab.requests[1].slideIndex, tab.requests[1].retryOf], [[], 2, 1, "m1"]);
});

test("other slides changed, this one did not: it is still sent at once", async () => {
  const tab = await failedOnTwo();
  await changed(tab, slides("新封面", "价格", "交期", "联系"));
  await tab.press("retry");
  assert.deepEqual([tab.asked, tab.requests[1].slideIndex], [[], 1]);
});

for (const [how, now] of [["one was added before it", ["封面", "目录", "价格", "交期"]], ["one before it was deleted", ["价格", "交期"]], ["they were put in another order", ["封面", "交期", "价格"]]] as const)
  test(`${how}: it says which slide has the number now, and sends nothing without a yes`, async () => {
    const tab = await failedOnTwo();
    await changed(tab, slides(...now));
    await tab.press("retry");
    assert.equal(tab.requests.length, 1);
    assert.equal(tab.asked.length, 1);
    assert.ok(tab.asked[0].includes("slide 2") && tab.asked[0].includes(now[1]), tab.asked[0]);
    tab.replies.push(true);
    await tab.press("retry");
    assert.deepEqual([tab.requests.length, tab.requests[1].slideIndex], [2, 1]);
  });

test("a request from before a reload, about which nothing is known: it asks", async () => {
  const tab = await openTab("slides", { markdown: slides("封面", "价格"), messages: [old] });
  await tab.press("retry");
  assert.deepEqual([tab.requests.length, tab.asked.length], [0, 1]);
  assert.ok(tab.asked[0].includes("价格"));
});

test("there is no slide with that number any more: nothing is sent, and the words are in the box", async () => {
  const tab = await openTab("slides", { markdown: slides("封面"), messages: [old] });
  await tab.type("再加一页");
  await tab.press("retry");
  assert.deepEqual([tab.requests.length, tab.asked.length, tab.alerts.length], [0, 0, 1]);
  assert.equal(tab.box(), "改短一点\n\n再加一页");
  await tab.reload();
  assert.equal(tab.box(), "改短一点\n\n再加一页");
});

test("what is in the box stays when a request comes back, also when it contains the same words; a second press adds nothing", async () => {
  for (const typed of ["不要改短一点", "改短一点就行", "先看价格\n\n改短一点吧"]) {
    const tab = await openTab("slides", { markdown: slides("封面"), messages: [old] });
    await tab.type(typed);
    await tab.press("retry");
    await tab.press("retry");
    assert.equal(tab.box(), `改短一点\n\n${typed}`);
    await tab.reload();
    assert.equal(tab.box(), `改短一点\n\n${typed}`);
  }
});

const SAID = {
  zh: { retry: "重试", ask: (now: string) => `这条要求当时是改第 2 页的，之后页面可能变过。${now}就改这一页吗？`, titled: "现在的第 2 页是「价格」。", untitled: "现在的第 2 页没有标题。",
    none: "现在没有第 2 页了，所以没有重试。这条要求已经放进输入框，请选好要改的页再发送。" },
  en: { retry: "retry", ask: (now: string) => `This request was about slide 2, but the slides may have changed since. ${now} Change this slide?`, titled: "Slide 2 is now “价格”.", untitled: "Slide 2 now has no title.",
    none: "There is no slide 2 any more, so the request was not sent again. It is back in the box: pick the slide to change, then send it." },
};
for (const lang of ["zh", "en"] as const) test(`${lang}: it names the slide, says when that has no title, and says when there is none`, async () => {
  const said = SAID[lang];
  const asks = async (second: string) => {
    const tab = await openTab("slides", { markdown: `# 封面\n\n---\n\n${second}\n`, messages: [old] }, { lang });
    await tab.press(said.retry);
    return tab.asked;
  };
  assert.deepEqual(await asks("# 价格"), [said.ask(said.titled)]);
  for (const untitled of ["只有一句话", "# ", "# ![](https://example.com/a.png)"]) assert.deepEqual(await asks(untitled), [said.ask(said.untitled)], untitled);
  const gone = await openTab("slides", { markdown: "# 封面\n", messages: [old] }, { lang });
  await gone.press(said.retry);
  assert.deepEqual(gone.alerts, [said.none]);
});

test("a request about all the slides, and one for a free page, is sent again without asking", async () => {
  for (const kind of ["slides", "page"] as const) {
    const tab = await openTab(kind, { markdown: slides("封面"), versionId: "v1", messages: [{ ...old, slideIndex: null }] });
    await tab.press("retry");
    assert.deepEqual([tab.asked.length, tab.requests.length], [0, 1], kind);
  }
});
