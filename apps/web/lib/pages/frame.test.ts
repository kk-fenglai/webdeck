import { test } from "node:test";
import assert from "node:assert/strict";
import { frameWrapper, pageDocument } from "./frame";

const url = (id: string) => `https://app.test/img/${id}?sig=1`;
const doc = (src: string, badges = false) => pageDocument(src, url, { badges });

test("CSP meta comes first in the document and blocks connections", () => {
  const out = doc(`<html><head><title>t</title></head><body>x</body></html>`);
  assert.ok(out.startsWith(`<meta http-equiv="Content-Security-Policy"`));
  assert.match(out, /connect-src 'none'/);
  assert.match(out, /default-src 'none'/);
  assert.match(out, /form-action 'none'/);
  assert.match(out, /img-src http:\/\/localhost:3000 data: blob:/);
  assert.match(out, /font-src https:\/\/fonts\.gstatic\.com/);
});

const META = '<meta http-equiv="Content-Security-Policy"';

test("CSP meta goes at the document start, never at a textual <head>", () => {
  assert.ok(doc(`<p>hi</p>`).startsWith(META));
  assert.ok(doc(`<!--<head>--><html><head></head></html>`).startsWith(META));
  assert.ok(doc(`<script>var s="<head>"</script><p>x</p>`).startsWith(META));
  assert.ok(doc(`<html><header>h</header></html>`).startsWith(META));
  const cm = doc(`<!-- x --><!DOCTYPE html><p>x</p>`);
  assert.ok(cm.startsWith(`<!-- x --><!DOCTYPE html>${META}`));
  const withType = doc(`<!DOCTYPE html>\n<!--<head>--><p>x</p>`);
  assert.ok(withType.startsWith(`<!DOCTYPE html>${META}`));
});

test("external scripts are removed, inline scripts stay", () => {
  const out = doc(`<head></head><body><script src="https://x.test/a.js"></script><script>var a=1;</script><SCRIPT type="module" SRC='b.js' async>
</SCRIPT><script/src="https://slash.test/c.js"></script><script type="module"src="//quote.test/a.js"></script></body>`);
  assert.doesNotMatch(out, /x\.test|b\.js|slash\.test|quote\.test/);
  assert.match(out, /<script>var a=1;<\/script>/);
});

test("page-supplied meta http-equiv is dropped, other meta stays", () => {
  const out = doc(`<head><meta http-equiv="refresh" content="0;url=https://evil.test"><meta HTTP-EQUIV='Content-Security-Policy' content="default-src *"><meta/http-equiv="refresh" content="0;url=https://slash.test"><meta content="0;url=//quote.test"http-equiv="refresh"><meta name="viewport" content="width=device-width"></head>`);
  assert.doesNotMatch(out, /evil\.test|default-src \*|slash\.test|quote\.test/);
  assert.match(out, /name="viewport"/);
  assert.equal(out.match(/http-equiv/gi)?.length, 1);
});

test("stored images get src from imageUrl and the id is escaped", () => {
  const out = doc(`<img data-wd-img="abc" alt="x"><img data-wd-img="a&quot;b" src="old.png"><img src="keep.png">`);
  assert.match(out, /<img data-wd-img="abc" alt="x" src="https:\/\/app\.test\/img\/abc\?sig=1">/);
  assert.match(out, /src="https:\/\/app\.test\/img\/a&quot;b\?sig=1"/);
  assert.doesNotMatch(out, /old\.png/);
  assert.match(out, /<img src="keep\.png">/);
});

test("imageUrl output cannot break out of the src attribute", () => {
  const out = pageDocument(`<img data-wd-img="a">`, () => `x" onerror="alert(1)`, { badges: false });
  assert.doesNotMatch(out, /" onerror=/);
});

test("scroll reporter is appended before </body> and posts wd:scroll", () => {
  const out = doc(`<body><p>x</p></body>`);
  const i = out.indexOf("wd:scroll");
  assert.ok(i > out.indexOf("<p>x</p>") && i < out.indexOf("</body>"));
  assert.doesNotMatch(out, /wd:height|ResizeObserver/);
  assert.ok(doc(`<p>x</p>`).includes("wd:scroll"));
});

test("badges wrap AI images only when enabled", () => {
  const src = `<img data-wd-img="a" data-wd-ai alt=""><img data-wd-img="b" alt="">`;
  const on = doc(src, true);
  assert.match(on, /<span data-wd-badge style="position:relative;display:inline-block"><img data-wd-img="a" data-wd-ai[^>]*><\/span><img data-wd-img="b"/);
  assert.match(on, /AI 生成/);
  const off = doc(src, false);
  assert.doesNotMatch(off, /data-wd-badge|AI 生成/);
});

test("frameWrapper sandboxes without allow-same-origin and escapes srcdoc", () => {
  const out = frameWrapper({ title: "T <x>", lang: "zh", srcdoc: `<p class="a">&amp;</p>` });
  const sb = /sandbox="([^"]*)"/.exec(out)![1];
  assert.equal(sb, "allow-scripts allow-popups allow-popups-to-escape-sandbox");
  assert.doesNotMatch(out, /allow-same-origin/);
  assert.match(out, /srcdoc="&lt;p class=&quot;a&quot;&gt;&amp;amp;&lt;\/p&gt;"|srcdoc="&lt;p class=&quot;a&quot;&gt;&amp;amp;&lt;\/p&gt;"/);
  assert.match(out, /<title>T &lt;x&gt;<\/title>/);
  assert.match(out, /<html lang="zh">/);
  assert.match(out, /style="position:fixed;inset:0;width:100%;height:100%;border:0"/);
});

test("frameWrapper checks message source, dispatches slidechange, includes head", () => {
  const out = frameWrapper({ title: "t", lang: "en", srcdoc: "", head: `<script id="trk"></script>` });
  assert.match(out, /e\.source!==[a-z]+\.contentWindow/);
  assert.doesNotMatch(out, /wd:height/);
  assert.match(out, /wd:scroll/);
  assert.match(out, /webdeck:scroll/);
  assert.match(out, /isFinite/);
  assert.match(out, /webdeck:slidechange/);
  assert.match(out, /detail:\{index:0\}/);
  assert.match(out, /<script id="trk"><\/script>/);
});

test("long hostile inputs finish quickly and keep the CSP at offset 0", () => {
  const inputs = [
    "<!--a-->".repeat(5000) + "<p>",
    "<script>".repeat(5000),
    '<script "'.repeat(5000),
    "<meta '".repeat(5000),
    "<img data-wd-img=\"a\" ".repeat(5000),
  ];
  for (const src of inputs) {
    const t = Date.now();
    const out = doc(src);
    assert.ok(Date.now() - t < 200, `slow on ${src.slice(0, 12)}: ${Date.now() - t}ms`);
    assert.ok(out.startsWith('<meta http-equiv="Content-Security-Policy"'));
  }
});
