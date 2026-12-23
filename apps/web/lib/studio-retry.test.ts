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
});

test("a request about all the slides, and one for a free page, is sent again without asking", async () => {
  for (const kind of ["slides", "page"] as const) {
    const tab = await openTab(kind, { markdown: slides("封面"), versionId: "v1", messages: [{ ...old, slideIndex: null }] });
    await tab.press("retry");
    assert.deepEqual([tab.asked.length, tab.requests.length], [0, 1], kind);
  }
});
