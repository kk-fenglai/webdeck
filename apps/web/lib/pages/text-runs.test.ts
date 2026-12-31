import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { EDIT_RUNTIME } from "./edit-runtime";
import { nthOf, readSpot, RUN_MARK } from "./text-messages";
import { markRuns, pageProof, replaceRun } from "./text-runs";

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
const picker = (seed = 7) => <T,>(all: T[]) => { seed = (seed * 48271) % 2147483647; return all[seed % all.length]; };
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
  const bits = ["<p>", "</p>", "<b>", "</b>", "<div class='x>y'>", "</div>", "<table>", "<tr>", "<td>", "</table>", "<li>", "字", "a &amp; b", "&nbsp;", "&copy ", "x < y", "<!-- c -->", "<br>", "<i>", "</i>", "<a href=x>", "</a>", "<svg>", "</svg>", "<script>if(a<b)'字'</script>", "<select><option>o</select>", "\r\n", "&notit;", "&#x4e2d;", "<textarea>t</textarea>", "<h2/>", "&emsp;", "\u3000"];
  const typed = ["新字", "</p><script>x</script>", "a&lt;b & <!--", "x"];
  const pick = picker();
  let tried = 0;
  for (let doc = 0; doc < 1500; doc++) {
    const html = "<!doctype html><body>" + Array.from({ length: 4 + (doc % 12) }, () => pick(bits)).join("");
    const before = words(html), read = new Set(browser(html).texts().map((t) => t.replace(/[ \t\n\r\f]+/g, " ").replace(/^ | $/g, "")));
    before.forEach((was, run) => {
      assert.ok(read.has(was), `"${was}" is not all that a browser reads there: ${html}`);
      const text = /^[\u00a0\u2003\u3000]*/.exec(was)![0] + pick(typed) + /[\u00a0\u2003\u3000]*$/.exec(was)![0], r = replaceRun(html, run, was, text);
      assert.ok("html" in r, html);
      const after = words(r.html);
      assert.deepEqual(after, before.with(run, text), html);
      let a = 0, z = 0;
      while (a < html.length && html[a] === r.html[a]) a++;
      while (z < html.length - a && z < r.html.length - a && html.at(-1 - z) === r.html.at(-1 - z)) z++;
      assert.doesNotMatch(html.slice(a, html.length - z), /<[a-z/!]/i, html);
      for (const [at, there] of [[/^[\u00a0\u2003\u3000]/, /^(&nbsp;|&emsp;|\u3000)/], [/[\u00a0\u2003\u3000]$/, /(&nbsp;|&emsp;|\u3000)$/]])
        if (at.test(was)) assert.doesNotMatch(html.slice(a, html.length - z), there, `the spaces at its ends: ${html}`);
      tried++;
    });
  }
  assert.ok(tried > 1500, String(tried));
});

test("spaces HTML does not fold are words: at the ends of a run they stay, and undo gives the page back byte for byte", () => {
  for (const space of ["&nbsp;", "&nbsp;&nbsp;", "\u3000\u3000", "&emsp;&emsp;", "&#160;", "&ensp;", "&thinsp;", "\u00a0", "\u2003", "\ufeff", " &nbsp; ", "\n  \u3000", "&#32;", "&#xA; &#x3000;", "&Tab;"]) {
    for (const [html, was, next] of [[`<p>${space}今天天气好</p>`, "好", "坏"], [`<p>合计:${space}<b>288</b></p>`, "合计", "总计"], [`<p>${space}合计${space}<b>288</b>${space}元</p>`, "合计", "总计"]]) {
      const page = `<!doctype html><body>${html}</body>`, before = words(page)[0];
      const made = changed(page, 0, before.replace(was, next));
      assert.equal(made, page.replace(was, next));
      assert.equal(changed(made, 0, before), page);
    }
  }
});

test("a space at the end that the person deletes is gone", () => {
  assert.equal(changed("<!doctype html><p>合计:&nbsp;<b>288</b>", 0, "合计:"), "<!doctype html><p>合计:<b>288</b>");
});

test("spaces alone are no words: nothing to click, and nothing that can be left of a text", () => {
  assert.deepEqual(words("<!doctype html><p>&nbsp;</p><p>\u3000 &emsp;</p><p>一</p>"), ["一"]);
  for (const text of ["\u00a0", " \u3000 \u2003"]) assert.equal(refused(PAGE, 0, "公司年会", text), "empty");
});

test("a sign that begins a character reference together with what is typed after it is written so that it stays itself", () => {
  const page = (words: string) => `<!doctype html><p>${words}</p><p>二</p>`;
  for (const [raw, next, made] of [["a & b", "a &lt b", "a &amp;lt b"], ["a & lt b", "a &lt b", "a &amp;lt b"], ["x&no", "x&not", "x&amp;not"], ["&#", "&#65", "&amp;#65"], ["&copy", "\u00a96", "\u00a96"], ["a & b", "a & c", "a & c"], ["R&D &amp; x", "R&D & y", "R&D &amp; y"]]) {
    const html = changed(page(raw), 0, next);
    assert.equal(html, page(made));
    assert.deepEqual(words(html), [next, "二"]);
    assert.equal(words(changed(html, 0, words(page(raw))[0]))[0], words(page(raw))[0], "and back");
  }
});

test("a text with very many spaces in the middle is changed at once", () => {
  const page = `<!doctype html><p>a${" ".repeat(150_000)}b</p>`, from = performance.now();
  assert.equal(changed(page, 0, "a c"), page.replace("b<", "c<"));
  assert.ok(performance.now() - from < 1500, `${performance.now() - from} ms`);
});

test("words that would read otherwise once they are stored are not stored", () => {
  assert.equal(refused(PAGE, 0, "公司年会", "公司\u0000年会"), "changed", "HTML drops this character");
});

/** The page as a browser has it: parse5 builds the tree the way browsers do. The preview's own script runs in it. */
function browser(html: string) {
  type Text = { nodeType: 3; data: string };
  type El = { nodeType: 1; tagName: string; childNodes: (Text | El)[]; getAttribute(name: string): string | null };
  const all: El[] = [];
  const build = (n: DefaultTreeAdapterTypes.ParentNode): El => {
    const e: El = { nodeType: 1, tagName: n.nodeName.toUpperCase(), childNodes: [], getAttribute: (name) => ("attrs" in n && n.attrs.find((a) => a.name === name)?.value) || null };
    all.push(e);
    e.childNodes = n.childNodes.flatMap((c): (Text | El)[] => (c.nodeName === "#text" ? [{ nodeType: 3, data: (c as DefaultTreeAdapterTypes.TextNode).value }] : "childNodes" in c ? [build(c)] : []));
    return e;
  };
  build(parse(html));
  let at: Text | null = null, last: unknown = null;
  const heard: Record<string, (e: object) => void> = {}, studio = { postMessage: (m: unknown) => { last = m; } };
  const doc = {
    createRange: () => { let n: Text; return { selectNodeContents: (x: Text) => { n = x; }, getClientRects: () => (n === at ? [{ left: 0, right: 50, top: 0, bottom: 20, width: 50, height: 20 }] : []) }; },
    querySelectorAll: () => all.filter((e) => e.getAttribute(RUN_MARK) !== null),
  };
  new Function("parent", "document", "addEventListener", "getComputedStyle", EDIT_RUNTIME)({ parent: studio }, doc, (type: string, f: (e: object) => void) => { heard[type] = f; }, () => ({ lineHeight: "20", fontSize: "16", fontWeight: "400" }));
  const texts = () => all.flatMap((e) => e.childNodes.filter((n): n is Text => n.nodeType === 3));
  return {
    texts: () => texts().map((n) => n.data),
    /** What the studio makes of the pointer being on the n-th text. */
    point: (n: number, known: string[]) => { at = texts()[n]; last = null; heard.mousemove({ target: all.find((e) => e.childNodes.includes(at!)), clientX: 5, clientY: 5 }); return last === null ? null : readSpot(last, known, { width: 800, height: 600 }); },
    put: (m: object) => heard.message({ source: studio, data: { type: "wd:put", ...m } }),
  };
}
/** Points at every text of the page as the browser has it and changes it. Whatever can be changed is changed right there, in the preview as in what is stored. */
function changesWhatIsPointedAt(html: string): { can: number; cannot: number } {
  const { html: marked, texts } = markRuns(html);
  let can = 0, cannot = 0;
  browser(marked).texts().forEach((_, n) => {
    const page = browser(marked), before = page.texts(), run = page.point(n, texts);
    if (!run || run.run === null) { if (run) cannot++; return; }
    can++;
    const text = `${texts[run.run]}新`;
    const r = replaceRun(html, run.run, texts[run.run], text);
    assert.ok("html" in r, html);
    page.put({ run: run.run, was: texts[run.run], nth: nthOf(texts, run.siblings, run.run), text });
    const now = page.texts();
    assert.deepEqual(now.flatMap((t, i) => (t === before[i] ? [] : [i])), [n], `${html}: the preview changes elsewhere`);
    assert.deepEqual(browser(markRuns(r.html).html).texts(), now, `${html}: the stored page is not what the preview shows`);
  });
  return { can, cannot };
}

test("a tag the browser makes two of names no words, so the same words beside it are never changed instead", () => {
  for (const [html, can] of [
    ["<p><b>重点<p>重点</p>", 0],
    ["<b>重点<p>重点</b>重点</p>", 1],
    ["<a href=x>重点<p>重点<a href=y>重点</a>", 1],
    ["<p><font color=red>重点<p>重点", 0],
    ["<table><tr><td><b>重点<td>重点</table>重点", 3],
    ["<table><b>重点<tr><td>重点</table>重点", 1],
    [`<b>重点<p ${RUN_MARK}="1">重点</b></p><i>重点</i>`, 1],
    ["<p><b>重点</b><p>重点</p>", 2],
  ] as const) assert.equal(changesWhatIsPointedAt(`<!doctype html><body>${html}`).can, can, html);
});

test("in tag soup, what is changed is what was pointed at, and the preview shows what is stored", () => {
  const bits = ["<p>", "</p>", "<b>", "</b>", "<a href=x>", "</a>", "<font size=2>", "</font>", "<table>", "<tr>", "<td>", "</table>", "<div>", "</div>", "<i>", "<li>", "<button>", "重点", "重点", "&nbsp;重点", "&#10;重点&#32; 重点&#x9;", "重点\u3000", " \n 重点  重点 ", "&nbsp;", "a & b", "<br>", `<p ${RUN_MARK}="0">`, `<b ${RUN_MARK}="1">`, "<svg><text>重点</text></svg>", "<pre>\n重点\n  重点</pre>"];
  const pick = picker(11);
  let can = 0, cannot = 0;
  for (let doc = 0; doc < 1200; doc++) {
    const all = changesWhatIsPointedAt("<!doctype html><body>" + Array.from({ length: 4 + (doc % 14) }, () => pick(bits)).join(""));
    can += all.can; cannot += all.cannot;
  }
  assert.ok(can > 1500 && cannot > 100, `${can} ${cannot}`);
});

test("pageProof shape hash is invariant to run text edits, sensitive to tag/attr/whitespace structure, and groups only repeating blocks", () => {
  const base = `<!doctype html><html><body><section><h1>Title</h1><p>Intro</p></section><table><tbody><tr><td>East</td><td>10%</td></tr><tr><td>South</td><td>20%</td></tr></tbody></table><ul><li>One<span>A</span></li><li>Two<span>B</span></li></ul></body></html>`;
  const edited = base.replace("Title", "New title").replace("East", "North");
  const p0 = pageProof(base), p1 = pageProof(edited);
  assert.equal(p0.shape, p1.shape, "pure text edits keep identical shape");
  assert.notEqual(p0.raws[0], p1.raws[0], "edited run raw hash changes");
  assert.equal(p0.raws[1], p1.raws[1], "untouched run raw hash stays");
  assert.equal(p0.groups[0], "", "single <section> without same-tag siblings does not lock the page");
  assert.equal(p0.groups[1], "", "single <section> without same-tag siblings does not lock sibling paragraph");
  assert.ok(p0.groups[2] !== "" && p0.groups[2] === p0.groups[3], "cells in row 1 share row 1 group hash");
  assert.notEqual(p0.groups[2], p1.groups[2], "editing East changes row 1 group hash");
  assert.notEqual(p0.groups[3], p1.groups[3], "editing East also invalidates 10% in the same row 1");
  assert.equal(p0.groups[4], p1.groups[4], "row 2 South group hash stays unchanged");
  assert.equal(p0.groups[5], p1.groups[5], "row 2 20% group hash stays unchanged");
  assert.ok(p0.groups[6] !== "" && p0.groups[6] === p0.groups[7], "runs in li 1 share li 1 group hash");
  assert.notEqual(p0.groups[6], p0.groups[8], "li 1 and li 2 have distinct group hashes");

  // structural changes MUST change shape (even with same run count or same text)
  assert.notEqual(pageProof("<div>a</div><div>b</div>").shape, pageProof("<div>ab</div>").shape);
  assert.notEqual(pageProof("<pre>A  B</pre>").raws[0], pageProof("<pre>A\nB</pre>").raws[0], "raw hash catches pre whitespace change");
  assert.notEqual(pageProof("<p>a</p><p>b</p>").shape, pageProof('<p>a</p><p class="x">b</p>').shape);
  const cards = `<div><div class="c"><h2>A</h2><p>1</p></div><div class="c"><h2>B</h2><p>2</p></div></div>`;
  const pc = pageProof(cards);
  assert.ok(pc.groups[0] !== "" && pc.groups[0] === pc.groups[1] && pc.groups[0] !== pc.groups[2], "same-tag sibling cards get per-card group hashes");
});

