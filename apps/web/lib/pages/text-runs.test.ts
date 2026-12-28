import { test } from "node:test";
import assert from "node:assert/strict";
import { RUN_MARK } from "./text-messages";
import { markRuns, replaceRun } from "./text-runs";

const PAGE = `<!doctype html><html><head><title>年会</title><style>p{color:red}</style></head><body><h1>公司年会</h1>
<p>AT&amp;T&nbsp;和 <b>年会</b>，
   晚上 6 点 &mdash; 准时&copy;</p><p>年会<p>年会<ul><li>年会<li data-x='a>b'>签到</ul>
<table><tr><td>单价<td>288</table><button onclick="go('年会')">报名</button>
<div data-wd-survey><fieldset data-wd-question="q1"><legend>来吗</legend><label><input type=radio name=q1 value=yes> 来</label></fieldset></div>
<img data-wd-img="im1" alt="年会"><img data-wd-gen="年会"><!-- 年会 --><script>var t="年会 <p>年会</p>"</script></body></html>`;
const words = (html: string) => markRuns(html).texts;
const changed = (html: string, run: number, text: string) => {
  const r = replaceRun(html, run, words(html)[run], text);
  assert.ok("html" in r, JSON.stringify(r));
  return r.html;
};
const refused = (html: string, run: number, was: string, text: string) => { const r = replaceRun(html, run, was, text); return "refused" in r ? r.refused : null; };

test("headings, paragraphs, lists, table cells, buttons and questions can be changed; scripts, styles, titles and comments cannot", () => {
  assert.deepEqual(words(PAGE), ["公司年会", "AT&T\u00a0和", "年会", "， 晚上 6 点 — 准时©", "年会", "年会", "年会", "签到", "单价", "288", "报名", "来吗", "来"]);
});

test("the preview differs from the stored page by the marks alone", () => {
  assert.equal(markRuns(PAGE).html.replace(new RegExp(` ${RUN_MARK}="[\\d,]+"`, "g"), ""), PAGE);
});

test("of words that stand there several times, the chosen one changes and nothing else", () => {
  const same = words(PAGE).flatMap((w, i) => (w === "年会" ? [i] : []));
  assert.equal(same.length, 4);
  const made = same.map((run) => changed(PAGE, run, "晚会"));
  assert.equal(new Set(made).size, 4);
  for (const html of made) {
    assert.equal(html.length, PAGE.length);
    assert.equal([...html].filter((c, i) => c !== [...PAGE][i]).length, 1);
  }
});

test("character references, line breaks and indents that nobody touched stay as they were", () => {
  assert.equal(changed(PAGE, 3, "， 晚上 7 点 — 准时©"), PAGE.replace("6 点", "7 点"));
  assert.equal(changed(PAGE, 1, "BT&T\u00a0和"), PAGE.replace("AT&amp;T&nbsp;和", "BT&amp;T&nbsp;和"));
  assert.equal(changed(changed(PAGE, 0, "晚会"), 0, "公司年会"), PAGE);
});

test("what is typed is text, whatever it looks like", () => {
  const typed = `</h1><script>alert(1)</script><img data-wd-gen="x"> &amp; "x"`;
  const html = changed(PAGE, 0, typed);
  assert.equal(words(html)[0], typed);
  assert.ok(html.includes("<h1>&lt;/h1&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;img data-wd-gen=\"x\"&gt; &amp;amp; \"x\"</h1>"));
  for (const tag of ["<script", "<img", "data-wd-question", "data-wd-survey", "<h1"]) assert.equal(html.replace("&lt;", "").split(tag).length, PAGE.split(tag).length, tag);
});

test("words that read differently by now are left alone, and so is a run that would be empty", () => {
  assert.equal(refused(PAGE, 0, "公司晚会", "x"), "changed");
  for (const run of [-1, 0.5, 13, NaN]) assert.equal(refused(PAGE, run, "公司年会", "x"), "changed");
  for (const text of ["", " \n\t "]) assert.equal(refused(PAGE, 0, "公司年会", text), "empty");
});

test("a page that has the mark itself does not confuse it", () => {
  const html = `<!doctype html><body><p ${RUN_MARK}="7">一</p><p>二</p></body>`;
  assert.ok(markRuns(html).html.includes(`<p ${RUN_MARK}="0" ${RUN_MARK}="7">`), "the first of two attributes counts");
});

test("in tag soup, everything outside the changed run stays byte for byte", () => {
  const bits = ["<p>", "</p>", "<b>", "</b>", "<div class='x>y'>", "</div>", "<table>", "<tr>", "<td>", "</table>", "<li>", "字", "a &amp; b", "&nbsp;", "&copy ", "x < y", "<!-- c -->", "<br>", "<i>", "</i>", "<a href=x>", "</a>", "<svg>", "</svg>", "<script>if(a<b)'字'</script>", "<select><option>o</select>", "\r\n", "&notit;", "&#x4e2d;", "<textarea>t</textarea>", "<h2/>"];
  const typed = ["新字", "</p><script>x</script>", "a&lt;b & <!-- ", "x"];
  let seed = 7, tried = 0;
  const pick = <T,>(all: T[]) => { seed = (seed * 48271) % 2147483647; return all[seed % all.length]; };
  for (let doc = 0; doc < 1500; doc++) {
    const html = "<!doctype html><body>" + Array.from({ length: 4 + (doc % 12) }, () => pick(bits)).join("");
    const before = words(html);
    before.forEach((was, run) => {
      const text = pick(typed), r = replaceRun(html, run, was, text);
      assert.ok("html" in r, html);
      const after = words(r.html);
      assert.deepEqual(after, before.with(run, text.trim()), html);
      let a = 0, z = 0;
      while (a < html.length && html[a] === r.html[a]) a++;
      while (z < html.length - a && z < r.html.length - a && html.at(-1 - z) === r.html.at(-1 - z)) z++;
      assert.doesNotMatch(html.slice(a, html.length - z), /<[a-z/!]/i, html);
      tried++;
    });
  }
  assert.ok(tried > 1500, String(tried));
});
