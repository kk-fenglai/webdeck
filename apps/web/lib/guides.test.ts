import test from "node:test";
import assert from "node:assert/strict";
import { DICT } from "@/lib/i18n/dict";
import { GUIDES, guideText, labelsIn } from "./guides";

const texts = GUIDES.flatMap((g) => [g.tag, g.title, g.note, g.intro, ...g.steps.flatMap((s) => [s.title, s.body]), ...g.tips].map((text) => ({ slug: g.slug, text })));

test("each guide has its own address", () => {
  assert.equal(new Set(GUIDES.map((g) => g.slug)).size, GUIDES.length);
});

test("a guide names the same product labels in both languages, and every one exists in the interface", () => {
  for (const { slug, text } of texts) {
    assert.deepEqual(labelsIn(text.en).sort(), labelsIn(text.zh).sort(), `${slug}: ${text.zh}`);
    for (const key of labelsIn(text.zh)) assert.ok(DICT[key], `${slug}: ${key}`);
  }
});

test("labels read as on screen", () => {
  const text = { zh: "点[[发布]]", en: "Click [[发布]]" };
  assert.equal(guideText(text, "zh"), "点「发布」");
  assert.equal(guideText(text, "en"), "Click “Publish”");
});

test("the English text has no Chinese left in it", () => {
  for (const { slug, text } of texts) assert.doesNotMatch(guideText(text, "en"), /[一-鿿]/, slug);
});
