import test from "node:test";
import assert from "node:assert/strict";
import { resolveStudioQuery, STUDIO_KINDS } from "./studio-kinds";
import { DICT } from "./i18n/dict";

test("default panel is ai", () => assert.deepEqual(resolveStudioQuery("proposal", {}), { panel: "ai", dialog: null, notice: null }));
test("old tab=analytics opens the analytics panel", () => assert.equal(resolveStudioQuery("proposal", { tab: "analytics" }).panel, "analytics"));
test("old tab=edit maps to ai", () => assert.equal(resolveStudioQuery("proposal", { tab: "edit" }).panel, "ai"));
test("old tabs open dialogs", () => {
  for (const [tab, dialog] of [["publish", "publish"], ["languages", "languages"], ["versions", "versions"], ["settings", "info"]] as const)
    assert.equal(resolveStudioQuery("proposal", { tab }).dialog, dialog);
});
test("pick opens the theme dialog", () => assert.equal(resolveStudioQuery("proposal", { pick: "signal,vault" }).dialog, "theme"));
test("empty pick opens the theme dialog too", () => assert.equal(resolveStudioQuery("proposal", { pick: "" }).dialog, "theme"));
test("notices from server actions", () => {
  assert.deepEqual(resolveStudioQuery("proposal", { tab: "publish", published: "1" }).notice, { key: "已发布" });
  assert.deepEqual(resolveStudioQuery("proposal", { tab: "versions", restored: "3" }).notice, { key: "已回退到第 {n} 版", vars: { n: "3" } });
});
test("report has no analytics panel", () => assert.equal(resolveStudioQuery("report", { tab: "analytics" }).panel, "ai"));
test("report data panel and dialogs", () => {
  assert.equal(resolveStudioQuery("report", { tab: "data" }).panel, "data");
  assert.equal(resolveStudioQuery("report", { tab: "versions" }).dialog, "versions");
  assert.equal(resolveStudioQuery("report", { tab: "publish" }).dialog, null);
  assert.equal(resolveStudioQuery("report", { tab: "languages" }).dialog, null);
});
test("labels and notices have English", () => {
  const keys = Object.values(STUDIO_KINDS).flatMap((k) => [k.primary, ...k.panels.map((p) => p.label), ...k.more.map((m) => m.label)]);
  keys.push("已发布", "已回退到第 {n} 版");
  for (const k of keys) assert.ok(DICT[k], k);
});
test("page analytics panel and dialogs", () => {
  assert.equal(resolveStudioQuery("page", { tab: "analytics" }).panel, "analytics");
  assert.equal(resolveStudioQuery("page", { tab: "languages" }).dialog, null);
  assert.equal(resolveStudioQuery("page", { tab: "theme" }).dialog, null);
  assert.equal(resolveStudioQuery("page", { tab: "publish" }).dialog, "publish");
  assert.equal(resolveStudioQuery("page", { tab: "versions" }).dialog, "versions");
});
