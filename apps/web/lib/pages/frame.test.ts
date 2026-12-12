import { test } from "node:test";
import assert from "node:assert/strict";
import { frameWrapper, pageDocument } from "./frame";

const url = (id: string) => `https://app.test/img/${id}?sig=1`;
const doc = (src: string, badges = false) => pageDocument(src, url, { badges });

test("CSP meta is the first element in head and blocks connections", () => {
  const out = doc(`<html><head><title>t</title></head><body>x</body></html>`);
  assert.match(out, /<head>\s*<meta http-equiv="Content-Security-Policy"/);
  assert.match(out, /connect-src 'none'/);
  assert.match(out, /default-src 'none'/);
  assert.match(out, /form-action 'none'/);
  assert.match(out, /img-src http:\/\/localhost:3000 data: blob:/);
  assert.match(out, /font-src https:\/\/fonts\.gstatic\.com/);
});

test("CSP is injected for fragments and head attributes", () => {
  assert.match(doc(`<p>hi</p>`), /^<head><meta http-equiv="Content-Security-Policy"/);
  assert.match(doc(`<html lang="zh"><body>x</body></html>`), /<html lang="zh"><head><meta http-equiv="Content-Security-Policy"/);
  assert.match(doc(`<html><header>h</header></html>`), /<html><head><meta http-equiv="Content-Security-Policy"/);
  assert.match(doc(`<head data-x="1"><title>t</title></head>`), /<head data-x="1"><meta http-equiv="Content-Security-Policy"/);
});

test("external scripts are removed, inline scripts stay", () => {
  const out = doc(`<head></head><body><script src="https://x.test/a.js"></script><script>var a=1;</script><SCRIPT type="module" SRC='b.js' async>
</SCRIPT></body>`);
  assert.doesNotMatch(out, /x\.test|b\.js/);
  assert.match(out, /<script>var a=1;<\/script>/);
});

test("page-supplied meta http-equiv is dropped, other meta stays", () => {
  const out = doc(`<head><meta http-equiv="refresh" content="0;url=https://evil.test"><meta HTTP-EQUIV='Content-Security-Policy' content="default-src *"><meta name="viewport" content="width=device-width"></head>`);
  assert.doesNotMatch(out, /evil\.test|default-src \*/);
  assert.match(out, /name="viewport"/);
  assert.equal(out.match(/http-equiv/gi)?.length, 1);
});

test("stored images get src from imageUrl and the id is escaped", () => {
  const out = doc(`<img data-wd-img="abc" alt="x"><img data-wd-img="a&quot;b" src="old.png"><img src="keep.png">`);
  assert.match(out, /<img data-wd-img="abc" alt="x" src="https:\/\/app\.test\/img\/abc\?sig=1">/);
  assert.match(out, /src="https:\/\/app\.test\/img\/a"b\?sig=1"|src="https:\/\/app\.test\/img\/a&quot;b/);
  assert.doesNotMatch(out, /old\.png/);
  assert.match(out, /<img src="keep\.png">/);
});

test("imageUrl output cannot break out of the src attribute", () => {
  const out = pageDocument(`<img data-wd-img="a">`, () => `x" onerror="alert(1)`, { badges: false });
  assert.doesNotMatch(out, /" onerror=/);
});

test("height reporter is appended before </body>", () => {
  const out = doc(`<body><p>x</p></body>`);
  const i = out.indexOf("wd:height");
  assert.ok(i > out.indexOf("<p>x</p>") && i < out.indexOf("</body>"));
  assert.match(out, /ResizeObserver/);
  assert.ok(doc(`<p>x</p>`).includes("wd:height"));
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
  assert.match(out, /width:100%;[^"]*border:0;display:block/);
});

test("frameWrapper checks message source, dispatches slidechange, includes head", () => {
  const out = frameWrapper({ title: "t", lang: "en", srcdoc: "", head: `<script id="trk"></script>` });
  assert.match(out, /e\.source!==[a-z]+\.contentWindow/);
  assert.match(out, /wd:height/);
  assert.match(out, /isFinite/);
  assert.match(out, /webdeck:slidechange/);
  assert.match(out, /detail:\{index:0\}/);
  assert.match(out, /<script id="trk"><\/script>/);
});
