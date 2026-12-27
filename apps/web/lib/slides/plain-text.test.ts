// Text pasted onto an empty slide is on the slide as it was written: compared character by character, spaces aside, in the
// page the author edits and in the one readers get.
import test from "node:test";
import assert from "node:assert/strict";
import { buildDeck, decodeEntities } from "../../../../packages/deck/src/markdown";
import { plainMarkdown } from "./plain-text";
import { typeText } from "./text-box";

const TEXTS: Record<string, string> = {
  "a plan": `新员工安全培训方案
培训讲师：林老师

一、课程安排
1. 上午 9:00 到 10:30，讲安全规定，约 3~5 个案例，每个 8~10 分钟。
2. 上午 10:45 到 12:00，参观车间，每组 8~10 人。
- 灭火器 4 个，规格 10*20*30 cm
- 安全帽每人一顶，型号 <A1> 或 M8_20
以上价格不含税，含税另加 6%。
有问题请写信到 training@example.com，或看 https://example.com/plan_a?x=1&y=2。`,
  "a mail": `王经理，您好：

1、数量 28,000 件，单价 US$3~5
2、交期 30~45 天，*不含*运输时间
3、包装 [标准纸箱]，尺寸 60*40*40 cm

> 上次您问：能不能分两批发货？
可以，第一批 10,000 件。

-- 
林老师
-----原始邮件-----
发件人：王经理 <wang@example.com>
主题：Re: 报价`,
  "signs of Markdown and of these slides": `* 星号开头
+ 86 138 0000 0000
- 5°C
>10 件
10) 第十条
3. 从三开始
价格*不含税，运费*另计
__init__ 和 _A1_
\`A1\` 型
\`\`\`
~~划掉~~
A&lt;5 和 A&copy;B
<b>粗</b> 尺寸<b10>毫米
[A1](B2)
[A1]: B2
合计 100
===
5\\*3 \\[[待补充: 甲]] \\\\<b>
  行首两格
    四格
　　全角两格
| a | b |
|---|---|
| 1 | 2 |
???
这行在问号后面
{{v:total}} 和 {{src: 表.xlsx}}
{{chart: a}}
[[待补充: 名字]]
https://example.com/[[待补充: 名字]]
<!-- .class: cover -->
尾行`,
  "a table": "项目\t单价\t备注\n桌子\t1,200\t含运费\n椅子\t300\t10*20 cm",
  English: "Safety training\r\nTrainer: Alex Morgan\r\n\r\n1. Rules of the workshop\r\nWrite to alex@example.com or see www.example.com/a_b_c",
  "a number sign on the first line without a space, or with more": "#1 仓库\n## 二\n# 三",
  "a line in the middle that begins with a number sign": "仓库检查安排\n# 3 号仓库\n上午 9:00 开始，10*20 cm 的牌子要换。",
};

const flat = (text: string) => text.replace(/\s/g, "");
const shown = (markdown: string, page: { for: "readers" } | { for: "studio"; editable: true }) => {
  const { html } = buildDeck(markdown, { ...page, themeCss: () => "" });
  const slides = html.slice(html.indexOf(">", html.indexOf("<main")) + 1, html.indexOf("</main>"));
  return flat(decodeEntities(slides.replace(/<aside class="notes">[\s\S]*?<\/aside>/g, "").replace(/<[^>]+>/g, "")));
};
const everyCharacter = (text: string, want = flat(text)) => {
  // the way it goes into the slides
  const { markdown } = typeText("", null, 0, plainMarkdown(text));
  assert.equal(shown(markdown, { for: "readers" }), want, `readers: ${JSON.stringify(text)}`);
  assert.equal(shown(markdown, { for: "studio", editable: true }), want, `studio: ${JSON.stringify(text)}`);
};

for (const [name, text] of Object.entries(TEXTS)) test(`every character of ${name} is shown`, () => everyCharacter(text));

test("a line that says only --- parts two slides, wherever it stands, and nothing else is lost by it", () => {
  const text = "---\ntitle: 一月\n---\n第一页\n--- \n1. 第二页\n----";
  assert.equal(buildDeck(typeText("", null, 0, plainMarkdown(text)).markdown, { for: "readers", themeCss: () => "" }).slides, 3);
  everyCharacter(text, "title:一月第一页1.第二页----");
});

test("only text whose first line is a heading is taken for Markdown and left as it is", () => {
  const written = "# 标题\n\n- **一**\n- 二";
  assert.equal(plainMarkdown(written), written);
  for (const text of ["## 标题\n**一**", "\n# 标题\n**一**", "#标题\n**一**", "一\n# 标题"]) assert.notEqual(plainMarkdown(text), text, text);
});

test("random plain text keeps every character", () => {
  const BITS = ["*", "**", "_", "~", "~~", "`", "```", "---", "???", "<", ">", "<!--", "-->", "<b>", "</p>", "&", "&amp;", "&lt;", "[", "]", "[[待补充: ", "]]", "{{v:a", "{{src:", "{{", "}}", "|", "\\", "#", "# ", "1. ", "1)", "- ", "+ ", "=", " ", "  ", "\t", "\u3000", "\n", "\n", "\n\n", "：", "。", "28,000", "3~5", "a@example.com", "中文字", "Word", "😀", "!", "](", ")", "(", "\"", "'", "^", ":", "."];
  let seed = 7;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: 1 + random(30) }, () => BITS[random(BITS.length)]).join("");
    const said = flat(text.split("\n").filter((line) => !/^---\s*$/.test(line)).join(""));
    if (said && !text.startsWith("# ")) everyCharacter(text, said);
  }
});
