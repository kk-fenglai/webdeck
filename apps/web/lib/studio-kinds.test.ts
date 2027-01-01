import test from "node:test";
import assert from "node:assert/strict";
import { resolveStudioQuery, STUDIO_KINDS, withoutAsked } from "./studio-kinds";
import { DICT } from "./i18n/dict";

test("default panel is ai", () => assert.deepEqual(resolveStudioQuery("slides", {}), { panel: "ai", dialog: null, notice: null }));
test("old tab=analytics opens the analytics panel", () => assert.equal(resolveStudioQuery("slides", { tab: "analytics" }).panel, "analytics"));
test("old tab=edit maps to ai", () => assert.equal(resolveStudioQuery("slides", { tab: "edit" }).panel, "ai"));
test("old tabs open dialogs", () => {
  for (const [tab, dialog] of [["publish", "publish"], ["languages", "languages"], ["versions", "versions"], ["settings", "info"]] as const)
    assert.equal(resolveStudioQuery("slides", { tab }).dialog, dialog);
});
test("pick opens the theme dialog", () => assert.equal(resolveStudioQuery("slides", { pick: "signal,vault" }).dialog, "theme"));
test("empty pick opens the theme dialog too", () => assert.equal(resolveStudioQuery("slides", { pick: "" }).dialog, "theme"));
test("notices from server actions", () => {
  assert.deepEqual(resolveStudioQuery("slides", { tab: "publish", published: "1" }).notice, { key: "已发布" });
  assert.equal(resolveStudioQuery("slides", { tab: "publish", published: "expired" }).notice, null);
  assert.deepEqual(resolveStudioQuery("slides", { tab: "versions", restored: "3" }).notice, { key: "已回退到第 {n} 版", vars: { n: "3" } });
});
test("slides panels and dialogs", () => {
  for (const tab of ["data", "text", "analytics"] as const) assert.equal(resolveStudioQuery("slides", { tab }).panel, tab);
  assert.equal(resolveStudioQuery("slides", { tab: "theme" }).dialog, "theme");
});
test("labels and notices have English", () => {
  const keys = Object.values(STUDIO_KINDS).flatMap((k) => [k.primary, ...k.panels.map((p) => p.label), ...k.more.map((m) => m.label)]);
  keys.push("已发布", "已回退到第 {n} 版");
  for (const k of keys) assert.ok(DICT[k], k);
});
test("page analytics panel and dialogs", () => {
  assert.equal(resolveStudioQuery("page", { tab: "analytics" }).panel, "analytics");
  assert.equal(resolveStudioQuery("page", { tab: "answers" }).panel, "answers");
  assert.equal(resolveStudioQuery("slides", { tab: "answers" }).panel, "ai");
  assert.equal(resolveStudioQuery("page", { tab: "languages" }).dialog, null);
  assert.equal(resolveStudioQuery("page", { tab: "theme" }).dialog, null);
  assert.equal(resolveStudioQuery("page", { tab: "publish" }).dialog, "publish");
  assert.equal(resolveStudioQuery("page", { tab: "versions" }).dialog, "versions");
});
test("how a translation ended is said once", () => {
  assert.equal(withoutAsked("slides", "tab=languages&done=de&untranslated=x~de:1:0", false), "tab=languages");
  assert.equal(withoutAsked("slides", "tab=languages&error=x&untranslated=x~de:1:0", true), "");
});
