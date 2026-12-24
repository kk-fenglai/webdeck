// When the AI cannot be used because of the site itself, sending or retrying opens a window that says so; nothing else
// does. The real studios, in the tab of ./test-studio.
import { openTab } from "./test-studio";
import test from "node:test";
import assert from "node:assert/strict";
import type { ErrorCode } from "./i18n/errors";

const SAID = { zh: { title: "提示", ok: "知道了", retry: "重试", text: "目前官网有问题，请联系技术支持" }, en: { title: "Notice", ok: "OK", retry: "retry", text: "There's a problem with our website right now. Please contact technical support." } };
const failed = (code: ErrorCode) => ({ events: [{ event: "turn", data: { messageId: "m1" } }, { event: "error", data: { message: { code } } }] });
const asked = { id: "m1", role: "user" as const, content: "改短一点", slideIndex: null, attachments: [{ id: "f1", name: "报价.xlsx" }] };

for (const kind of ["slides", "page"] as const) for (const lang of ["zh", "en"] as const) {
  const { title, ok, retry, text } = SAID[lang];
  const has = kind === "slides" ? { markdown: "# 封面\n" } : { versionId: "v1" };

  test(`${kind}, ${lang}: sending and every retry open the window; closed, the request is still there and the box is ready`, async () => {
    const tab = await openTab(kind, has, { lang });
    await tab.type("改短一点");
    tab.answers.push(failed("ai.unavailable"));
    await tab.send();
    assert.equal(tab.window(), title);
    assert.ok(tab.text().includes(text));
    await tab.press(ok);
    assert.equal(tab.window(), null);
    assert.ok(tab.text().includes("改短一点"));
    assert.ok(tab.inBox());
    tab.answers.push(failed("ai.unavailable"));
    await tab.press(retry);
    assert.equal(tab.window(), title);
    await tab.closeWindow();
    assert.equal(tab.window(), null);
    assert.ok(tab.inBox());
    assert.deepEqual([tab.requests[1].message, tab.requests[1].retryOf], ["改短一点", "m1"]);
  });

  test(`${kind}, ${lang}: a reload does not open it, and the request is there with its file and its retry`, async () => {
    const tab = await openTab(kind, { ...has, messages: [asked], files: { f1: "报价.xlsx" } }, { lang });
    assert.equal(tab.window(), null);
    assert.ok(tab.text().includes("改短一点") && tab.text().includes("报价.xlsx"));
    tab.answers.push(failed("ai.unavailable"));
    await tab.press(retry);
    assert.equal(tab.window(), title);
    tab.project.messages = [asked];
    await tab.reload();
    assert.equal(tab.window(), null);
    tab.answers.push({ events: [{ event: "turn", data: { messageId: "m2" } }, { event: "reply", data: { text: "好了" } }, { event: "done", data: { markdown: "# 封面\n", mark: "x", data: { values: {}, charts: {} }, notices: [], versionId: "v2" } }] });
    await tab.press(retry);
    assert.equal(tab.window(), null);
    assert.deepEqual((tab.requests.at(-1) as { attachments: string[] }).attachments, ["f1"]);
  });
}

test("a refusal that does not say why is told beside the request, which stays with its file; no window", async () => {
  for (const kind of ["slides", "page"] as const) {
    const tab = await openTab(kind, { ...(kind === "slides" ? { markdown: "# 封面\n" } : { versionId: "v1" }), messages: [asked], files: { f1: "报价.xlsx" } }, { lang: "zh" });
    tab.answers.push(failed("ai.notAllowed"));
    await tab.press("重试");
    assert.equal(tab.window(), null);
    for (const words of ["这次没有完成，可以改改内容再试；如果仍然不行，请联系技术支持", "改短一点", "报价.xlsx"]) assert.ok(tab.text().includes(words), words);
    await tab.leave();
  }
});

test("no other failure opens it", async () => {
  for (const kind of ["slides", "page"] as const) for (const answer of [...(["ai.busy", "ai.unreachable", "ai.interrupted", "ai.tooLong", "ai.rejected", "ai.refused", "ai.notAllowed", "ai.failed", "timeout"] as const).map(failed), "no connection" as const, { status: 500 }]) {
    const tab = await openTab(kind, kind === "slides" ? { markdown: "# 封面\n" } : { versionId: "v1" });
    await tab.type("改短一点");
    tab.answers.push(answer);
    await tab.send();
    assert.equal(tab.window(), null, JSON.stringify(answer));
    await tab.leave();
  }
});
