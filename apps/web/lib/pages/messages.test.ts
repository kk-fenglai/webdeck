import test from "node:test";
import assert from "node:assert/strict";
import { busyMessage } from "./lock";
import { translatePageMessage } from "./messages";

test("the busy message keeps the holder's name in English", () => {
  assert.equal(translatePageMessage("en", busyMessage("王芳")), "王芳 is having the AI edit this page. Please wait.");
  assert.equal(translatePageMessage("zh", busyMessage("王芳")), "王芳 正在让 AI 修改，请稍等");
});

test("the busy message without a name, and other turn failures, have English", () => {
  assert.equal(translatePageMessage("en", busyMessage(null)), "Someone is editing this page. Please wait.");
  assert.equal(translatePageMessage("en", "AI 没有写出完整的页面，请再试一次"), "The AI did not write a complete page. Please try again.");
  assert.equal(translatePageMessage("en", "这次要写的内容太多，AI 一次写不完，没有保存。请拆成几次，每次只提一部分"),
    "This request is too big for the AI to finish in one go, so nothing was saved. Please split it into a few smaller requests.");
  assert.equal(translatePageMessage("en", "没有保存：页面在这期间有了新版本，请再试一次"), "Not saved: The page got a new version meanwhile. Please try again.");
});
