import "./connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import type { DeckData } from "@webdeck/deck";
import { alreadyPublished, renderDeckHtml } from "./publish";
import { reportEmbed } from "./slides/content";

const data = (n: number): DeckData => ({ values: { price: { key: "price", label: "单价", value: n, source: null, edited: null } }, charts: {} });
const draft = {
  title: "报价 <A&B>", period: "2026-W51" as string | null, department: "销售部" as string | null, author: "林伟" as string | null,
  theme: "vault", customerName: null as string | null, company: "Kaiyue", markdown: "# 报价 {{v:price}}\n", data: data(4.2),
};
/** The page a publish of this draft writes, as versionToPublish renders it. */
const page = (d: typeof draft) => (version: number, publishedAt: Date) =>
  renderDeckHtml({ title: d.title, lang: "zh-CN", theme: d.theme, customerName: d.customerName, kind: "slides" }, { name: d.company, brand: {} }, d.markdown, undefined, d.data,
    reportEmbed(d, d.department, d.author, version, d.data, publishedAt), {}).html;
const published = { version: 3, html: page(draft)(3, new Date("2026-12-22T06:19:46.123Z")) };

test("publishing the same slides again keeps the published version", () => {
  assert.equal(alreadyPublished(published, page(draft)), true);
});

test("anything a reader or the page's data copy would show differently needs a new version", () => {
  const changes: Partial<typeof draft>[] = [
    { title: "新报价" }, { period: "2026-W52" }, { period: null }, { department: "市场部" }, { author: "王芳" }, { theme: "signal" },
    { customerName: "Müller" }, { company: "Kaiyue GmbH" }, { markdown: "# 新报价 {{v:price}}\n" }, { data: data(4.35) },
  ];
  for (const change of changes) assert.equal(alreadyPublished(published, page({ ...draft, ...change })), false, JSON.stringify(change));
});

test("a version an AI turn saved was never published, so the first publish makes its own", () => {
  const saved = renderDeckHtml({ title: draft.title, lang: "zh-CN", theme: draft.theme, customerName: null, kind: "slides" }, { name: draft.company, brand: {} }, draft.markdown, undefined, draft.data, undefined, {}).html;
  assert.equal(alreadyPublished({ version: 1, html: saved }, page(draft)), false);
});
