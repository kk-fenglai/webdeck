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
  const text = slides.replace(/<aside class="notes">[\s\S]*?<\/aside>/g, "").replace(/<[^>]+>/g, "");
  // a browser knows many more names than decodeEntities, and would show their signs
  return flat(decodeEntities(text.replace(/&(?!(?:amp|lt|gt|quot);)(?=[A-Za-z]\w*;)/g, "SIGN ")));
};
/** What each writing looks like in the box: nothing is added where it is shown as it is, then a backslash, and only for the slides' own marks a number. */
const IN_THE_BOX: Record<string, string> = {
  "见 [1] 和 [附件]": "见 [1] 和 [附件]", "[ ] 待办": "[ ] 待办", "[[附件]]": "[[附件]]", "{{total}}": "{{total}}", "{{value: 3}}": "{{value: 3}}",
  "安全帽，型号 <A1>": "安全帽，型号 <A1>", "温度 < 30": "温度 < 30", "a<b": "a<b", "10*20*30 cm，3~5 天，8~10 人": "10*20*30 cm，3~5 天，8~10 人", "AT&T，C:\\temp": "AT&T，C:\\temp",
  "https://example.com/a_b?x=1&y=2": "https://example.com/a_b?x=1&y=2", "[[见 www.example.com/a_b*": "[[见 www.example.com/a_b*",
  "[1]: 说明": "[1\\]: 说明", "[1](附件)": "[1\\](附件)", "<b>粗</b>": "\\<b>粗\\</b>", "王经理 <wang@example.com>": "王经理 \\<wang@example.com>", "A&lt;5": "A\\&lt;5", "A&copy;B": "A\\&copy;B", "&LT;": "\\&LT;", "A&copy B": "A&copy B",
  "价格*不含税，运费*另计": "价格*不含税，运费\\*另计", "1. 约 3~5 个，10*20 cm": "1\\. 约 3~5 个，10*20 cm", "- <A1> [1]": "\\- <A1> [1]", "> 3": "\\> 3", "???": "\\???",
  "<!-- 注释 -->": "<\\!-- 注释 -->", "<!-- .class: cover -->": "<\\!-- .class: cover -->", "<!-- steps -->": "<\\!-- steps -->",
  "[[待补充: 名字]]": "&#91;[待补充: 名字]]", "[[TODO: a]]": "&#91;[TODO: a]]", "[[To confirm: a]]": "&#91;[To confirm: a]]",
  "{{src: 表.xlsx}}": "&#123;{src: 表.xlsx}}", "{{v:total}}": "&#123;{v:total}}", "{{chart：a}}": "&#123;{chart：a}}",
  "https://example.com/?a=1&amp;b=2": "https://example.com/?a=1&amp;amp;b=2",
};

const everyCharacter = (text: string, want = flat(text)) => {
  // the way it goes into the slides
  const { markdown } = typeText("", null, 0, plainMarkdown(text));
  assert.equal(shown(markdown, { for: "readers" }), want, `readers: ${JSON.stringify(text)}`);
  assert.equal(shown(markdown, { for: "studio", editable: true }), want, `studio: ${JSON.stringify(text)}`);
};

for (const [name, text] of Object.entries(TEXTS)) test(`every character of ${name} is shown`, () => everyCharacter(text));

for (const [text, box] of Object.entries(IN_THE_BOX)) test(`in the box: ${text}`, () => {
  assert.equal(plainMarkdown(text), box);
  everyCharacter(text);
});

test("what stands on one line is not read together with the next", () => {
  for (const text of ["1. 说明 <!--\n.class: cover\n-->", "说明 {{src: 表\n一}} 完", "说明 [[待补充: 表\n一]] 完", "[1]\n[1]: 说明"]) everyCharacter(text);
});

test("signs that stand right behind an address are kept", () => {
  for (const text of ["www.example.com/a_b</p>&lt;", "https://example.com/a&amp;{{src:", "*www.example.com/a_b*</b>"]) everyCharacter(text);
});

test("lines with nothing to see on them make no paragraph", () => {
  assert.equal(plainMarkdown("一\n\n \u200b\n　\n二\u200b"), "一\n\n二");
});

test("a long line that shows as it is stays so, and in one that does not, with many signs, not every sign is tried", () => {
  const long = "10*20 <A1> ".repeat(100).trim();
  assert.equal(plainMarkdown(long), long);
  assert.equal(plainMarkdown(`1. ${long}`), `1\\. ${long.replaceAll("*", "\\*").replaceAll("<", "\\<")}`);
});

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
  const BITS = ["*", "**", "_", "~", "~~", "`", "```", "---", "???", "<", ">", "<!--", "-->", "<!-- steps -->", ".class: a", "<b>", "</p>", "<A1>", "< 30", "a<b", "&", "&amp;", "&lt;", "&copy;", "&LT;", "&#169;", "[", "]", "[1]", "[附件]", "[[附件]]", "[[待补充: ", "[[TODO", "[[To confirm", "]]", "{{v:a", "{{src:", "{{chart:a}}", "{{total}}", "{{", "}}", "|", "\\", "#", "# ", "1. ", "1)", "- ", "+ ", "=", " ", "  ", "\t", "\u3000", "\n", "\n", "\n\n", "：", "。", "28,000", "3~5", "10*20", "a@example.com", "www.example.com/a_b", "https://example.com/a?x=1&y=2", "中文字", "Word", "😀", "!", "](", ")", "(", "\"", "'", "^", ":", "."];
  // mulberry32, always from the same start
  let state = 7;
  const random = (n: number) => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: 1 + random(30) }, () => BITS[random(BITS.length)]).join("");
    const said = flat(text.split("\n").filter((line) => !/^---\s*$/.test(line)).join(""));
    if (said && !text.startsWith("# ")) everyCharacter(text, said);
  }
});
