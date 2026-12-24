// What has no content cannot be published, and the button says so. The real studios, in the tab of ./test-studio.
import { openTab, type Kind } from "./test-studio";
import test from "node:test";
import assert from "node:assert/strict";

const FULL: Record<Kind, object> = { slides: { markdown: "# 封面\n" }, page: { versionId: "v1" } };
const NEEDS: Record<Kind, string[]> = { slides: ["Submit", "Present", "Publish"], page: ["Publish"] };

for (const kind of ["slides", "page"] as const) for (const lang of ["en", "zh"] as const) test(`${kind}, ${lang}: without content nothing that needs it can be pressed, and each says why`, async () => {
  const names = lang === "en" ? NEEDS[kind] : NEEDS[kind].map((n) => ({ Submit: "提交", Present: "放映", Publish: "发布" })[n]!);
  const empty = await openTab(kind, {}, { lang });
  for (const name of names) assert.deepEqual([empty.disabled(name), empty.title(name)], [true, lang === "en" ? "Nothing here yet." : "还没有内容。"], name);
  await empty.press(names.at(-1)!);
  assert.equal(empty.window(), null);
  const full = await openTab(kind, FULL[kind], { lang });
  for (const name of names) assert.deepEqual([full.disabled(name), full.title(name)], [false, undefined], name);
});

test("slides: a link that is live can still be managed when nothing is left of the slides", async () => {
  const tab = await openTab("slides", { published: true });
  assert.equal(tab.disabled("Publishing settings"), false);
});
