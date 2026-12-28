import test from "node:test";
import assert from "node:assert/strict";
import { askedTitle } from "./asked-title";
import { MAX_MESSAGE } from "./message-limit";
import { followTitle, nextTitle, provisionalTitle } from "./first-turn";

/** A sentence, and the title it names word for word. */
const NAMED: [string, string][] = [
  ["给德国客户做一份橱柜报价，标题叫 Alpine 500 报价单，单价 180 美元", "Alpine 500 报价单"],
  ["标题叫做春季新品，给法国客户", "春季新品"],
  ["帮我做个页面，标题就叫春季新品吧", "春季新品"],
  ["标题是「不锈钢保温杯 2026」，介绍三款产品", "不锈钢保温杯 2026"],
  ["标题要叫“法国站首发”。风格简单一点", "法国站首发"],
  ["做产品介绍，封面标题：匠心橱柜\n产品 Alpine 500\n起订量 30 套", "匠心橱柜"],
  ["标题：不锈钢保温杯报价 内容包括三款产品", "不锈钢保温杯报价"],
  ["标题:红色系列保温杯；下个月发", "红色系列保温杯"],
  ["（标题：AI 客服方案）给老板看", "AI 客服方案"],
  ["页面的标题为《出口德国的一百天》", "出口德国的一百天"],
  ["网站标题就用「春季新品」", "春季新品"],
  ["标题叫 Spring Fair 2026", "Spring Fair 2026"],
  ["Make a quotation for Müller. title: Alpine 500 quotation. Price 180 USD", "Alpine 500 quotation"],
  ["Title: Big Summer Sale\nThree products, MOQ 30 sets", "Big Summer Sale"],
  ["title: 1,000 bottles for Lidl, with a table", "1,000 bottles for Lidl"],
  ["Make a deck titled Spring Catalogue 2026, three products", "Spring Catalogue 2026"],
  ["A page titled \"spring at the mill\" for German buyers", "spring at the mill"],
  ["Three products for Lidl. Call it The Alpine Range", "The Alpine Range"],
  ["Make a price list and call it “Kaiyue prices”, in English", "Kaiyue prices"],
  ["The title is \"Made in Ningbo\". Keep it short", "Made in Ningbo"],
];

/** Sentences that speak of a title without naming one, or not the page's. */
const NOT_NAMED = [
  "标题要醒目，给德国客户做报价", "标题用蓝色，给德国客户做报价", "标题：要醒目一点", "标题：蓝色，正文：黑色", "标题：24 号字，居中",
  "标题是重点，做大一点", "标题叫得响亮一点", "标题叫什么好？给德国客户的报价", "标题叫春季新品怎么样？", "标题叫「春季新品」好不好", "标题叫人眼前一亮",
  "标题你来定，给德国客户做报价", "标题：待定，先写内容", "标题：自拟", "副标题叫匠心制造，给德国客户做报价", "小标题：产品、价格、交期",
  "第三页标题叫交货方式，其余你定", "第一页：封面\n第二页：标题：产品参数", "标题是「产品」的那一页删掉", "标题叫「甲」或「乙」", "原来的标题是「旧目录」，换一个",
  "标题：春季\n三款产品\n标题：夏季\n两款产品", "表格要有标题、价格两列", "标题不要叫春季新品", "标题是「春季」，不对，标题是「夏季」", "标题：产品介绍、价格、交期", "标题：XXX",
  "the title should be short, for a German buyer", "The title is important, make it stand out", "title: bold and centered", "Title: blue", "title: TBD, write the rest first",
  "Make the title big and blue", "call it a day after three slides", "Call it whatever you like", "customers call it The Beast, make a page about it", "Don't call it Spring Fair",
  "a section titled Shipping Terms near the end", "slide 3 title: Shipping", "subtitle: Made in Ningbo", "column title: Price", "Contact: Anna Weber\nTitle: Purchasing Manager",
  "make a deck titled Spring Fair for German buyers", "",
];

test("a title the request names is the page's name", () => {
  for (const [said, title] of NAMED) assert.equal(provisionalTitle(said), title, said);
});

test("a request that only speaks of a title gives the page its opening words, as before", () => {
  for (const said of NOT_NAMED) assert.ok(said.replace(/\s+/g, " ").startsWith(provisionalTitle(said)), `${said} -> ${provisionalTitle(said)}`);
});

test("the cover does not replace a title the author asked for", () => {
  const said = "给德国客户做报价，标题叫 Alpine 报价单，三款产品";
  assert.equal(nextTitle("Alpine 报价单", "", "# 德国客户橱柜方案", [said]), null);
  assert.equal(nextTitle("Alpine 报价单", "# Alpine 报价单", "# 橱柜方案（精简版）", [said, "精简一下"]), null);
  assert.equal(followTitle("Alpine 报价单", "Alpine 报价单", "橱柜方案", [said]), null, "a web page is named by the same rule");
});

test("asking for another title later renames the page when its cover takes that title", () => {
  const said = ["标题叫春季新品，三款产品", "标题改成「夏季新品」"];
  assert.equal(nextTitle("春季新品", "# 春季新品", "# 夏季新品", said), "夏季新品");
  assert.equal(nextTitle("春季新品", "# 春季新品 2026", "# 夏季新品", said), "夏季新品");
  assert.equal(nextTitle("春季新品", "# 夏季新品", "# 夏季新品", said), null, "renamed back by hand");
});

test("a title asked for after the page was named from its opening words becomes its name", () => {
  assert.equal(nextTitle("给德国客户做报价", "", "# 橱柜方案 2026", ["给德国客户做报价", "标题叫春季新品"]), "春季新品");
});

test("a name the author typed stays, whatever title was asked for", () => {
  assert.equal(nextTitle("我自己起的名字", "", "# 春季新品", ["标题叫春季新品，三款产品"]), null);
});

test("opening words are not cut inside a word or an emoji", () => {
  assert.equal(provisionalTitle("Launch plan for our brand new garden furniture collection"), "Launch plan for our brand new garden");
  assert.equal(provisionalTitle(`${"新".repeat(39)}🎉发布`), "新".repeat(39));
  assert.equal(provisionalTitle(`${"新".repeat(35)}👨‍👩‍👧发布会`), "新".repeat(35));
  assert.equal(provisionalTitle(`${"新".repeat(37)}🇩🇪🇫🇷`), "新".repeat(37));
  assert.equal(provisionalTitle(`${"新".repeat(39)}❤️`), "新".repeat(39));
  assert.equal(provisionalTitle("a".repeat(60)), "a".repeat(40), "one long word has no better place to end");
});

test("a page named by the old 40-character cut still takes its cover title", () => {
  const said = "Launch plan for our brand new garden furniture collection";
  assert.equal(nextTitle(said.slice(0, 40).trim(), "", "# Garden 2026", [said]), "Garden 2026");
});

test("white space of any kind and length stands for one space, or for the end of a line", () => {
  for (const gap of [" ", "   ", "\t", "\u00a0", "\u3000", " \u3000\t "]) {
    assert.equal(askedTitle(`给客户做报价，标题叫${gap}Alpine${gap}报价单，三款`), "Alpine 报价单", JSON.stringify(gap));
    assert.equal(askedTitle(`Three products.${gap}Title:${gap}Spring${gap}Fair`), "Spring Fair", JSON.stringify(gap));
  }
  for (const end of ["\n", "\r\n", " \r\n\t\r\n ", "\n\n\n"]) assert.equal(askedTitle(`标题：春季新品${end}三款产品`), "春季新品", JSON.stringify(end));
});

/** The best of three, so that a busy machine is not taken for a slow rule. */
const quick = (name: string, said: string) => {
  let ms = Infinity;
  for (let i = 0; i < 3 && ms > 200; i++) { const start = performance.now(); askedTitle(said); ms = Math.min(ms, performance.now() - start); }
  assert.ok(ms <= 200, `${name}: ${Math.round(ms)} ms`);
};
const LEADS = ["标题", "标题叫", "标题：", "标题是", "title", "title:", "title is", "the title", "titled", "call it", "I would like to call it"];

test("a long run of white space after an opening is read at once", () => {
  // the longest request there can be, and twice that, where the slow way took seconds on any machine
  for (const lead of LEADS) for (const gap of [" ", "\n", "\t", "\r\n", "\u00a0", "\u3000", "\u2028"]) for (const length of [MAX_MESSAGE, 2 * MAX_MESSAGE]) {
    quick(`${JSON.stringify(lead + gap)}, ${length}`, lead + gap.repeat(length / gap.length) + "x");
  }
});

test("reading takes no longer per character when a title is named again and again on one line", () => {
  // ten times the longest request: at its length even the slow way took only 10 ms
  for (const again of ["标题：甲，", "标题叫甲，", "标题是「甲」 ", "title: A, ", "标题叫Aa. ", "titled Aa, "]) quick(again, again.repeat((10 * MAX_MESSAGE) / again.length));
});
