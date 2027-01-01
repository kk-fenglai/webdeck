// Legal pages come from docs/legal/*.md directly, never show owner-only draft notes, and cannot ship with unfilled placeholders.
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  findAllLegalGaps,
  findLegalGaps,
  formatLegalGaps,
  LEGAL_DOCS,
  LEGAL_LANGS,
  loadLegalDocument,
  parseLegalMarkdown,
} from "./legal";
import { LegalArticle } from "@/components/legal-article";

test("legal gap checker catches placeholders, draft notes, unfilled markers, and HTML comments", () => {
  const sample = [
    "# Allpage 隐私政策（草稿）",
    "> **草稿，还没有生效。**",
    "> 生效日期：[[待补充：生效日期]]",
    "## 1. 我们是谁",
    "- 法定名称：[[To be added: legal name]]",
    "<!-- 给主人的备注 -->",
    "## 2. 其他",
    "这里还有 TODO 和 待确认 的内容。",
  ].join("\n");

  const gaps = findLegalGaps(sample, "docs/legal/sample.zh.md");
  const kinds = gaps.map((g) => g.kind);
  assert.ok(kinds.includes("draft-note"), "catches draft title/banner");
  assert.ok(kinds.includes("placeholder"), "catches [[...]] placeholders");
  assert.ok(kinds.includes("owner-note"), "catches HTML comments");
  assert.ok(kinds.includes("unfilled-marker"), "catches TODO / 待确认");
  assert.ok(gaps.some((g) => g.section === "1. 我们是谁" && g.match.includes("To be added")));
  assert.ok(gaps.some((g) => g.section === "2. 其他" && g.match === "TODO"));

  const report = formatLegalGaps(gaps);
  assert.match(report, /docs\/legal\/sample\.zh\.md:3/);
  assert.match(report, /\[\[待补充：生效日期\]\]/);
});

test("legal gap checker passes when a document has no placeholders or draft notes", () => {
  const clean = [
    "# Allpage Privacy Policy",
    "",
    "> Effective date: 2027-01-01",
    "",
    "## 1. Who we are",
    "",
    "- Operator: zolzy.",
    "- Contact: hello@zolzy.dev",
  ].join("\n");

  assert.deepEqual(findLegalGaps(clean, "docs/legal/clean.en.md"), []);
});

test("owner-only draft notes never appear in parsed or rendered legal pages", () => {
  const withNotes = [
    "# Allpage 隐私政策（草稿）",
    "> **草稿，还没有生效。** 写着 `[[待补充：……]]` 的地方还没有定。",
    ">",
    "> 生效日期：2027-01-01",
    "<!-- 给主人的内部备注 -->",
    "## 1. 我们是谁",
    "正文保留 **加粗** 和 [链接](https://policies.google.com/privacy)。",
  ].join("\n");

  const doc = parseLegalMarkdown(withNotes);
  assert.equal(doc.title, "Allpage 隐私政策");
  assert.equal(doc.effectiveDate, "生效日期：2027-01-01");

  const html = renderToStaticMarkup(createElement(LegalArticle, { doc }));
  assert.doesNotMatch(html, /草稿，还没有生效|（草稿）|给主人的内部备注/);
  assert.match(html, /<h1>|class="/);
  assert.match(html, /<strong[^>]*>加粗<\/strong>/);
  assert.match(html, /href="https:\/\/policies\.google\.com\/privacy"/);
});

test("all four docs/legal markdown sources parse cleanly and hide owner banners on render", () => {
  for (const kind of LEGAL_DOCS) {
    for (const lang of LEGAL_LANGS) {
      const doc = loadLegalDocument(kind, lang);
      assert.ok(doc.title.length > 0, `${kind}.${lang} has title`);
      assert.doesNotMatch(doc.title, /草稿|draft/i, `${kind}.${lang} strips draft marker from title`);
      assert.ok(doc.blocks.length > 10, `${kind}.${lang} has content blocks`);

      const html = renderToStaticMarkup(createElement(LegalArticle, { doc }));
      assert.doesNotMatch(html, /草稿，还没有生效|This is a draft and is not in force/i);
      if (kind === "privacy") {
        assert.match(html, /overflow-x-auto/, "tables are wrapped for mobile scrolling");
      }
    }
  }
});

test("legal drafts have no unfilled placeholders or draft notes before shipping", () => {
  const gaps = findAllLegalGaps();
  assert.equal(gaps.length, 0, formatLegalGaps(gaps));
});
