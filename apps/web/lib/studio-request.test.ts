// What someone typed for the AI in a studio and has not sent, or has sent without the server taking it, is still there
// after the page is loaded again. The real studios, in the tab of ./test-studio.
import { openTab, type Kind } from "./test-studio";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const TWO = "# 封面\n\n---\n\n## 价格\n";
const has = (kind: Kind) => (kind === "slides" ? { markdown: TWO } : { versionId: "v1" });
const TURN = { event: "turn", data: { messageId: "m1" } };
const FAILED = { event: "error", data: { message: { code: "ai.unavailable" } } };

for (const kind of ["slides", "page"] as const) {
  test(`${kind}: typed and not sent, it is there after a reload and after coming back`, async () => {
    const tab = await openTab(kind, has(kind));
    await tab.type("第二页改短一点");
    await tab.reload();
    assert.equal(tab.box(), "第二页改短一点");
    await tab.leave();
    await tab.comeBack();
    assert.equal(tab.box(), "第二页改短一点");
  });

  test(`${kind}: emptied, or taken by the server, it does not come back; what was typed meanwhile stays`, async () => {
    const tab = await openTab(kind, has(kind));
    await tab.type("改短");
    await tab.type("");
    await tab.reload();
    assert.equal(tab.box(), "");
    await tab.type("改短");
    tab.answers.push({ events: [TURN, FAILED] });
    await tab.send();
    tab.project.messages.push({ id: "m1", role: "user", content: "改短", slideIndex: null, attachments: [] });
    await tab.type("再加一页");
    await tab.reload();
    assert.equal(tab.box(), "再加一页");
  });

  test(`${kind}: sent and refused, it is in the box and survives a reload, with what was typed meanwhile`, async () => {
    const tab = await openTab(kind, has(kind));
    await tab.type("改短");
    tab.answers.push({ status: 409, body: { error: { code: "lock.busy", params: { name: "乙" } } } });
    await tab.send();
    assert.equal(tab.box(), "改短");
    await tab.reload();
    assert.equal(tab.box(), "改短");
  });

  for (const how of ["no connection", "never", { status: 500 }] as const) test(`${kind}: sent, and the server did not take it (${JSON.stringify(how)}): a reload brings it back`, async () => {
    const tab = await openTab(kind, has(kind));
    await tab.type("改短");
    tab.answers.push(how);
    await tab.send();
    await tab.type("再加一页");
    await tab.reload();
    assert.equal(tab.box(), "改短\n\n再加一页");
  });

  test(`${kind}: sent, and the page was left before the answer: it does not come back when the server has it, also as the same words sent before`, async () => {
    const said = (id: string) => ({ id, role: "user" as const, content: "改短", slideIndex: null, attachments: [] });
    const tab = await openTab(kind, { ...has(kind), messages: [said("m0")] });
    for (const taken of [false, true]) {
      if (!taken) await tab.type("改短");
      await tab.send();
      if (taken) tab.project.messages = [said("m0"), said("m1")];
      await tab.reload();
      assert.equal(tab.box(), taken ? "" : "改短");
    }
  });

  test(`${kind}: nobody else gets it, and a browser that keeps nothing still works`, async () => {
    const tab = await openTab(kind, has(kind));
    await tab.type("改短");
    await tab.reload("u2");
    assert.equal(tab.box(), "");
    await tab.reload("u1");
    assert.equal(tab.box(), "改短");
    const none = await openTab(kind, has(kind), { storage: false });
    await none.type("改短");
    assert.equal(none.box(), "改短");
    none.answers.push({ events: [TURN, FAILED] });
    await none.send();
    assert.equal(none.requests[0].message, "改短");
  });

  test(`${kind}: the first sentence from /home and the words in the box do not replace each other`, async () => {
    const tab = await openTab(kind);
    await tab.type("另外加一页价格");
    await tab.leave();
    tab.local.setItem("webdeck:first:u1:d1", JSON.stringify({ message: "做一份报价", attachments: [], failed: [] }));
    tab.answers.push("no connection");
    await tab.comeBack();
    assert.equal(tab.requests[0].message, "做一份报价");
    assert.equal(tab.box(), "另外加一页价格");
    await tab.reload();
    assert.equal(tab.box(), "做一份报价\n\n另外加一页价格");
  });

  test(`${kind}: an upload the browser breaks off because the page is left was still uploading; one that failed before was not`, async () => {
    const tab = await openTab(kind, { markdown: "# 封面\n" });
    await tab.attach("旧的.pdf");
    await tab.uploadFails();
    await tab.attach("合同.pdf");
    await tab.leaving();
    await tab.uploadFails();
    await tab.reload();
    assert.ok(tab.text().includes("Check the sources and add any that are missing: 合同.pdf"), tab.text());
    assert.doesNotMatch(tab.text(), /旧的/);
  });

  test(`${kind}: files that were in the box are not shown as attached after a reload; it says where they are`, async () => {
    const tab = await openTab(kind, has(kind));
    await tab.attach("价格.csv");
    await tab.uploaded();
    await tab.attach("合同.pdf");
    await tab.reload();
    assert.ok(tab.text().includes("These files are already uploaded and in the sources. No need to add them again: 价格.csv"), tab.text());
    assert.ok(tab.text().includes("These files were still uploading when you left or reloaded the page. Check the sources and add any that are missing: 合同.pdf"), tab.text());
    await tab.type("用上价格");
    await tab.reload();
    assert.match(tab.text(), /in the sources/);
    tab.answers.push({ events: [TURN, FAILED] });
    await tab.send();
    assert.deepEqual(tab.requests[0].attachments, []);
    await tab.reload();
    assert.doesNotMatch(tab.text(), /in the sources|still uploading/);
  });
}

test("the notes about files, in Chinese", async () => {
  const tab = await openTab("page", has("page"), { lang: "zh" });
  await tab.attach("价格.csv");
  await tab.uploaded();
  await tab.attach("合同.pdf");
  await tab.reload();
  assert.ok(tab.text().includes("这些文件已经传好，在素材里，不用重新添加：价格.csv"), tab.text());
  assert.ok(tab.text().includes("上次离开或刷新时，这些文件还没传完。请看看素材里有没有，没有就重新添加：合同.pdf"), tab.text());
});

test("the words for the AI and the slides' own text are kept apart", async () => {
  const tab = await openTab("slides", has("slides"));
  const slidesText = JSON.stringify({ text: TWO, base: TWO, mark: "m", changedAt: "2026-12-23T00:00:00.000Z", sent: [] });
  tab.session.setItem("webdeck:unsent:u1:d1:other", slidesText);
  await tab.type("改短");
  await tab.type("");
  assert.equal(tab.session.getItem("webdeck:unsent:u1:d1:other"), slidesText);
  assert.equal([...tab.session.items.keys()].filter((k) => k.endsWith(":slides-text")).length, 0);
});

test("no studio keeps the box's words in memory alone", () => {
  for (const file of ["slides-studio", "page-studio"]) {
    const code = readFileSync(new URL(`../components/${file}.tsx`, import.meta.url), "utf8");
    assert.match(code, /<PanelComposer value=\{request\.text\} onChange=\{request\.setText\}/, file);
  }
});
