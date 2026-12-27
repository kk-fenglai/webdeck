// Text pasted onto an empty slide is on the slide as it was written: compared character by character, spaces aside, in the
// page the author edits and in the one readers get.
import test from "node:test";
import assert from "node:assert/strict";
import { buildDeck, decodeEntities } from "../../../../packages/deck/src/markdown";
import { pastePlain } from "./plain-text";
import { typeText } from "./text-box";

/** Pasted onto a slide with nothing on it. */
const plainMarkdown = (text: string) => pastePlain("", 0, 0, text)?.text ?? text;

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

// a space without a width is not seen
const flat = (text: string) => text.replace(/[\s\u200b]/g, "");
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

const BITS = ["*", "**", "_", "~", "~~", "`", "```", "---", "???", "<", ">", "<!--", "-->", "<!-- steps -->", ".class: a", "<b>", "</p>", "<A1>", "< 30", "a<b", "&", "&amp;", "&lt;", "&copy;", "&LT;", "&#169;", "[", "]", "[1]", "[附件]", "[[附件]]", "[[待补充: ", "[[TODO", "[[To confirm", "]]", "{{v:a", "{{src:", "{{chart:a}}", "{{total}}", "{{", "}}", "|", "\\", "#", "# ", "1. ", "1)", "- ", "+ ", "=", " ", "  ", "\t", "\u3000", "\n", "\n", "\n\n", "：", "。", "28,000", "3~5", "10*20", "a@example.com", "www.example.com/a_b", "https://example.com/a?x=1&y=2", "中文字", "Word", "😀", "!", "](", ")", "(", "\"", "'", "^", ":", "."];
/** mulberry32, always from the same start */
const randomFrom = (state: number) => (n: number) => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };

test("random plain text keeps every character", () => {
  const random = randomFrom(7);
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: 1 + random(30) }, () => BITS[random(BITS.length)]).join("");
    const said = flat(text.split("\n").filter((line) => !/^---\s*$/.test(line)).join(""));
    if (said && !text.startsWith("# ")) everyCharacter(text, said);
  }
});

/** Pastes `text` at the "‸" of `box`, or over what stands between two of them; "‸" is in the result where the caret is. */
function paste(box: string, text: string): string | null {
  const [left, ...rest] = box.split("‸"), right = rest.at(-1)!;
  const whole = rest.length > 1 ? left + rest.join("") : left + right;
  const put = pastePlain(whole, left.length, whole.length - right.length, text);
  return put && `${put.text.slice(0, put.caret)}‸${put.text.slice(put.caret)}`;
}
// the line before keeps a "---" at the beginning from opening the settings of the slides
const both = (markdown: string) => [shown(`\n${markdown}`, { for: "readers" }), shown(`\n${markdown}`, { for: "studio", editable: true })];
const REPORT = "价格*不含税，运费*另计\n型号 <b>，交期 30~45 天", IS = "价格*不含税，运费\\*另计\n\n型号 \\<b>，交期 30~45 天";
const TABLE = "| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |";

/** Where it is pasted, what, what stands in the box then, and what a reader sees. */
const PLACES: [name: string, box: string, text: string, want: string, sees: string][] = [
  ["behind a title", "报价清单\n‸", REPORT, `报价清单\n\n${IS}‸`, "报价清单价格*不含税，运费*另计型号<b>，交期30~45天"],
  ["over everything", "‸旧报价‸", REPORT, `${IS}‸`, "价格*不含税，运费*另计型号<b>，交期30~45天"],
  ["over parts of three slides", "甲‸一\n\n---\n\n二\n\n---\n\n三‸乙", "*x*", "甲*x\\*‸乙", "甲*x*乙"],
  ["a word in a line", "甲 ‸乙", "10*20 ", "甲 10*20 ‸乙", "甲10*20乙"],
  ["a star where the line has one", "价格*不含税‸元", "，运费*另计", "价格*不含税，运费\\*另计‸元", "价格*不含税，运费*另计元"],
  ["the end of a mark", "见 [[‸", "待补充: 甲]]", "见 [[&#24453;补充: 甲]]‸", "见[[待补充:甲]]"],
  ["the inside of a mark", "见 [[‸]]", "待补充", "见 [[待补&#20805;‸]]", "见[[待补充]]"],
  ["the end of a value", "{{‸", "v:a}}", "{{v:a}&#125;‸", "{{v:a}}"],
  ["behind an address", "https://example.com/a‸", "_b", "https://example.com/a_b‸", "https://example.com/a_b"],
  ["a tag behind an address", "https://example.com/a‸", "<b>*x*", "https://example.com/a \\<b>*x\\*‸", "https://example.com/a<b>*x*"],
  ["between an address and a mark", "https://example.com/a‸~~划~~", "1. 甲~~|", "https://example.com/a 1\\. 甲\\~\\~|‸~~划~~", "https://example.com/a1.甲~~|划"],
  ["a sign at the end of bold text", "**重点‸**说明", "（一）", "**重点（一）\u200b‸**说明", "重点（一）说明"],
  ["a dash in a line", "- 甲‸", "- 乙", "- 甲- 乙‸", "甲-乙"],
  ["a dash where a line begins", "‸甲", "- 乙", "\\- 乙‸甲", "-乙甲"],
  ["a number where an item begins", "- ‸", "1. 乙", "- 1\\. 乙‸", "1.乙"],
  ["the end of a number", "1‸", ". 甲", "1\\. 甲‸", "1.甲"],
  ["lines into a line", "甲‸乙", "一\n二*x*\n三", "甲一\n\n二*x\\*\n\n三‸乙", "甲一二*x*三乙"],
  ["a line with its end before another", "‸乙", "一\n", "一‸\n\n乙", "一乙"],
  ["a line with its end into a line", "甲‸乙", "一\n", "甲一‸\n\n乙", "甲一乙"],
  ["between two lines", "甲\n‸\n乙", "一", "甲\n\n一‸\n\n乙", "甲一乙"],
  ["lines behind an item", "- 甲\n‸\n- 乙", "- 一\n二", "- 甲\n\n\\- 一\n\n二‸\n\n- 乙", "甲-一二乙"],
  ["before code", "‸```\na*b*\n```", "一", "一‸\n\n```\na*b*\n```", "一a*b*"],
  ["into a cell", TABLE.replace("1", "1‸"), "x|y\n**z**\n1. q", TABLE.replace("1", "1x\\|y<br>**z\\*\\*<br>1. q‸"), "ab1x|y**z**1.q234"],
  ["into bold text in a cell", TABLE.replace("1", "**1**‸"), "一\n二", TABLE.replace("1", "**1**一<br>二‸"), "ab1一二234"],
  ["behind a row", `${TABLE.replace("2 |", "2 |‸")}\n\n尾`, "x|y\n1. z", `${TABLE}\n\nx|y\n\n1\\. z‸\n\n尾`, "ab1234x|y1.z尾"],
  ["before a table", `‸${TABLE}`, "x|y", `x|y‸\n\n${TABLE}`, "x|yab1234"],
  ["--- on a line of its own", "甲\n‸", "---\n*乙*", "甲\n\n---\n\n*乙\\*‸", "甲*乙*"],
  ["--- in a line", "甲‸乙", "---", "甲---‸乙", "甲---乙"],
  ["into code", "甲 `a‸b` 乙", "*x*\n&lt;", "甲 `a*x* &lt;‸b` 乙", "甲a*x*&lt;b乙"],
  ["into an address of a link", "[字](https://example.com/‸)", "a*b*", "[字](https://example.com/a*b*‸)", "字"],
  ["a value into an address of a link", "[字](https://example.com/‸)", "{{v:a}}", "[字](https://example.com/{{v:a}}‸)", "字"],
  ["the end of a link", "[字](https://example.com/‸", ")", "[字](https://example.com/ \\)‸", "[字](https://example.com/)"],
  ["a sign behind slanted text", "_斜_‸", "（一）", "_斜_（一）‸", "斜（一）"],
  ["below an item, over an empty line", "- 甲\n\n      ‸", "*x*", "- 甲\n\n      *x*‸", "甲*x*"],
  ["lines before a line right below another", "甲\n‸乙", "一\n二", "甲\n\n一\n\n二‸乙", "甲一二乙"],
  ["beside a named address", "[1]: https://example.com\n\n见‸", " [1]", "[1]: https://example.com\n\n见 [1\\]‸", "见[1]"],
];
for (const [name, box, text, want, sees] of PLACES) test(`pasted: ${name}`, () => {
  assert.equal(paste(box, text), want);
  assert.deepEqual(both(want.replace("‸", "")), [sees, sees]);
});

test("pasted into one of the slides' marks it goes as it is", () => {
  assert.equal(paste("{{src: a‸.pdf}}", "*b*"), "{{src: a*b*‸.pdf}}");
  assert.equal(paste("[[待补充: ‸]]", "*b*"), "[[待补充: *b*‸]]");
  assert.equal(paste("```\n‸\n```", "*b*"), null);
  assert.equal(paste("甲\n‸", "# 标题\n**一**"), null, "a text that begins with a heading is Markdown");
});

test("what is pasted again and again looks the same every time", () => {
  let box = "甲 *乙‸";
  for (let n = 0; n < 4; n++) box = paste(box, "&amp;*x*")!;
  assert.equal(box, `甲 *乙${"\\&amp;*x\\*".repeat(4)}‸`);
  assert.deepEqual(both(box.replace("‸", "")), Array(2).fill(`甲*乙${"&amp;*x*".repeat(4)}`));
});

test("random text at a random place, or over a random part, of random slides: every character of it is shown, and what was there stays as it was", () => {
  const INLINE = ["甲乙", "价格 10*20 cm", "**粗体**", "*斜*", "~~划~~", "`代码 a`", "[字](https://example.com/a)", "[[待补充: 名]]", "{{src: 表.xlsx}}", "https://example.com/a_b ", "见 [[", "一个 *", "word ", "，", "\\*星\\*", "&#91;[待补充: 子]]", "<A1>", " "];
  const random = randomFrom(11), one = <T,>(all: T[]) => all[random(all.length)];
  const line = () => Array.from({ length: 1 + random(4) }, () => one(INLINE)).join("");
  const block = () => one([() => line(), () => `# ${line()}`, () => `${line()}\n${line()}`, () => `- ${line()}\n- ${line()}`, () => `1. ${line()}\n2. ${line()}`, () => `> ${line()}`, () => `| a | b |\n|---|---|\n| ${line()} | 2 |\n| 3 | ${line()} |`, () => "```\n甲 *a*\n```", () => "---", () => ""])();
  // inside a mark a letter breaks it as well, and text goes in as it is
  const MARKS = /\[\[待补充[^\]]*\]\]|\{\{[^}]*\}\}|\[字\]\([^)]*\)|`[^`\n]+`|```[^`]*```|\*+|~~|&#91;\[|\\\*|https:[\w/.]*|<A1>|\[\[|^[-|]+$|^\d\. |^- |^[>#] /gm;
  const seen = new Set<string>();
  for (let i = 0; i < 3000; i++) {
    const box = Array.from({ length: 1 + random(4) }, block).join("\n\n"), text = Array.from({ length: 1 + random(one([4, 12])) }, () => one(BITS)).join("");
    const from = random(box.length + 1), to = random(3) ? from : from + random(box.length - from + 1);
    if (!text.trim() || text.startsWith("# ") || [...box.matchAll(MARKS)].some((m) => [from, to].some((at) => at > m.index && at < m.index + m[0].length))) continue;
    seen.add(`${box}‸${from}‸${to}‸${text}`);
    const left = box.slice(0, from), right = box.slice(to), markdown = pastePlain(box, from, to, text)?.text;
    // into code it goes as it is
    if (markdown === undefined) continue;
    // what the slides show with a letter there, on the same line or on one of its own, or beside a table
    const pasted = [text, text.replace(/^\s*---\s*$/gm, "")].map(flat), now = both(markdown);
    const wants = ["Q", "\n\nQ\n\n", "Q\n\n", "\n\nQ"].map((letter) => both(left + letter.replace("Q", "\ue123") + right));
    const was = both(left + right);
    const fits = now.every((page, k) => pasted.some((said) => wants.some((w) => w[k].replace("\ue123", () => said) === page && w[k] !== page) || [...Array(page.length + 1).keys()].some((at) => page.startsWith(said, at) && page.slice(0, at) + page.slice(at + said.length) === was[k])));
    assert.ok(fits, JSON.stringify({ left, right, text, markdown, now, was }));
  }
  assert.ok(seen.size > 1000, `${seen.size} different ones`);
});
