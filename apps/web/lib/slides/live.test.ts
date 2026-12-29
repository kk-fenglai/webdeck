import test from "node:test";
import assert from "node:assert/strict";
import { buildDeck } from "../../../../packages/deck/src/markdown";
import type { DeckData, DeckValue } from "../../../../packages/deck/src/data";
import { liveIsOutdated } from "./live";

const value = (n: number): DeckValue => ({ key: "a", label: "a", value: n, source: null, edited: null });
const data = (n: number): DeckData => ({ values: { a: value(n) }, charts: {} });
const draft = { kind: "slides" as const, customerName: null, brand: {}, title: "报价 <A&B>", theme: "vault", markdown: "# 报价 {{v:a}}\n", data: data(1) };
const html = buildDeck(draft.markdown, { for: "studio", meta: { title: draft.title, theme: draft.theme }, data: draft.data, themeCss: () => "" }).html;
const live = { markdown: draft.markdown, html, data: { charts: {}, values: { a: value(1) } } };

test("a link that shows the draft is up to date", () => assert.equal(liveIsOutdated(draft, live), false));

test("changed text, numbers, title or theme each leave the link behind", () => {
  assert.equal(liveIsOutdated({ ...draft, markdown: "# 新报价 {{v:a}}\n" }, live), true);
  assert.equal(liveIsOutdated({ ...draft, data: data(2) }, live), true);
  assert.equal(liveIsOutdated({ ...draft, title: "报价" }, live), true);
  assert.equal(liveIsOutdated({ ...draft, theme: "signal" }, live), true);
});
