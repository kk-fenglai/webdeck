import test from "node:test";
import assert from "node:assert/strict";
import { cardsText, type KnowledgeCard } from "./cards";
import { MAX_CARD_CHARS, MAX_CARDS, selectCards, type CardRequest } from "./select";

const card = (model: string, name: string, over: Partial<KnowledgeCard> = {}): KnowledgeCard => ({
  id: model, model, name, category: null, description: null, specs: {}, priceRange: null, moq: null, certs: null, leadTime: null, packing: null, ...over,
});
const catalogue = [
  card("K-200", "封边机", { category: "板材机械" }),
  card("K-2000", "重型封边机", { category: "板材机械" }),
  card("E1-18", "胶合板", { category: "板材", specs: { 环保等级: { value: "E1" } } }),
  card("LED-60", "Panel light", { category: "Lighting", description: "Aluminium frame" }),
];
const pick = (message: string, over: Partial<CardRequest> = {}, cards = catalogue) => selectCards(cards, { message, context: "", cited: [], ...over }).cards.map((c) => c.model);

test("a named model comes first however it is written, and a longer model number is not taken for it", () => {
  for (const message of ["给客户写 K-200 的介绍", "k200 one-pager", "Offer for K 200 please"]) assert.deepEqual(pick(message), ["K-200"], message);
  assert.equal(pick("K-2000 封边机报价")[0], "K-2000");
});

test("a series names every model that starts with its letters", () => {
  assert.deepEqual(pick("介绍 K 系列"), ["K-200", "K-2000"]);
  assert.deepEqual(pick("K-Series overview"), ["K-200", "K-2000"]);
});

test("words of the request find cards by name, category and specs, in Chinese and English", () => {
  assert.deepEqual(pick("写一页胶合板，强调 E0 环保"), ["E1-18"]);
  assert.deepEqual(pick("A page about our aluminium lighting"), ["LED-60"]);
});

test("a request about products in general takes every card, the matching ones first", () => {
  const got = pick("做一份公司产品目录，突出胶合板");
  assert.equal(got[0], "E1-18");
  assert.equal(got.length, catalogue.length);
  assert.equal(pick("Create a product catalogue").length, catalogue.length);
});

test("a request that has nothing to do with the cards gets none, and neither does an empty knowledge base", () => {
  assert.deepEqual(pick("写 2026 年第 50 周的工作总结，团队有 18 个人"), []);
  assert.deepEqual(pick("做一份公司产品目录", {}, []), []);
});

test("a model in the page or the attached files counts, and so does a card the page already cites", () => {
  assert.deepEqual(pick("标题短一点", { context: "## LED-60 的参数" }), ["LED-60"]);
  assert.deepEqual(pick("标题短一点", { cited: ["K-200"] }), ["K-200"]);
  assert.deepEqual(pick("标题短一点", { context: "板材机械介绍" }), []);
});

test("the number of cards and their total length are limited, and the rest is announced", () => {
  const many = Array.from({ length: 60 }, (_, i) => card(`M-${100 + i}`, "水泵"));
  const some = selectCards(many, { message: "水泵报价", context: "", cited: [] });
  assert.equal(some.cards.length, MAX_CARDS);
  assert.equal(some.omitted, 20);
  assert.match(cardsText(some), /20 more reviewed cards were not sent/);

  const long = many.map((c) => ({ ...c, description: "长".repeat(3000) }));
  const few = selectCards(long, { message: "M-159 水泵", context: "", cited: [] });
  assert.equal(few.cards[0].model, "M-159");
  assert.ok(few.cards.length < 10);
  assert.ok(few.cards.map((c) => JSON.stringify(c).length).reduce((a, b) => a + b) < MAX_CARD_CHARS * 1.2);
});
