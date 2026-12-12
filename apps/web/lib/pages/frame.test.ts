import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { frameWrapper, pageCsp, pageDocument, pageHeaders, wrapperCsp } from "./frame";

const url = (id: string) => `https://app.test/img/${id}?sig=1`;
/** Stored images: every id gets a URL; ids starting with "a" were drawn by the image model. */
const image = (id: string) => ({ url: url(id), ai: id.startsWith("a") });
const doc = (src: string, badges = false) => pageDocument(src, image, { badges });

test("pageCsp is the exact header policy and sandboxes without allow-same-origin", () => {
  const csp = pageCsp("https://app.test");
  assert.equal(
    csp,
    "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https://app.test data: blob:; media-src https://app.test; connect-src 'none'; form-action 'none'; base-uri 'none'",
  );
  assert.ok(csp.startsWith("sandbox allow-scripts"));
  assert.doesNotMatch(csp, /allow-same-origin/);
});

test("pageHeaders carries the CSP and the hardening headers", () => {
  assert.deepEqual(pageHeaders("https://app.test"), {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": pageCsp("https://app.test"),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex",
  });
});

test("pageDocument leaves page scripts and meta tags alone: the CSP header is the boundary", () => {
  const head = `<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=https://evil.test"><script src="https://x.test/a.js"></script><script>var a=1;</script></head>`;
  const out = doc(`${head}<body><p>x</p></body></html>`);
  assert.ok(out.startsWith(head));
  assert.doesNotMatch(out, /Content-Security-Policy/);
});

test("stored images get src from imageUrl and the id is escaped", () => {
  const out = doc(`<img data-wd-img="abc" alt="x"><img data-wd-img="a&quot;b" src="old.png"><img src="keep.png"><img data-wd-img="c" />`);
  assert.match(out, /<img data-wd-img="abc" alt="x" src="https:\/\/app\.test\/img\/abc\?sig=1">/);
  assert.match(out, /src="https:\/\/app\.test\/img\/a&quot;b\?sig=1"/);
  assert.doesNotMatch(out, /old\.png/);
  assert.match(out, /<img src="keep\.png">/);
  assert.match(out, /<img data-wd-img="c" src="https:\/\/app\.test\/img\/c\?sig=1">/);
});

test("imageUrl output cannot break out of the src attribute", () => {
  const out = pageDocument(`<img data-wd-img="a">`, () => ({ url: `x" onerror="alert(1)`, ai: false }), { badges: false });
  assert.doesNotMatch(out, /" onerror=/);
});

test("scroll reporter goes before the last </body>, or at the end without one", () => {
  const out = doc(`<body><p>x</p></body></html>`);
  const i = out.indexOf("wd:scroll");
  assert.ok(i > out.indexOf("<p>x</p>") && i < out.lastIndexOf("</body>"));
  assert.ok(out.endsWith("</body></html>"));
  const bare = doc(`<p>x</p>`);
  assert.ok(bare.startsWith("<p>x</p><script>"));
  assert.ok(bare.endsWith("</script>"));
  assert.match(bare, /wd:scroll/);
});

test("badges wrap the images stored as AI images, whatever attributes the page carries, and only when enabled", () => {
  const src = `<img data-wd-img="a" alt=""><img data-wd-img="b" data-wd-ai alt="">`;
  const on = doc(src, true);
  assert.match(on, /<span data-wd-badge style="position:relative;display:inline-block"><img data-wd-img="a"[^>]*><\/span><img data-wd-img="b"/);
  assert.equal((on.match(/<span data-wd-badge/g) ?? []).length, 1, "the page's own data-wd-ai attribute decides nothing");
  assert.match(on, /<style>span\[data-wd-badge\]::after\{content:"AI 生成"/);
  assert.match(pageDocument(src, image, { badges: true, lang: "en" }), /content:"AI generated"/);
  const off = doc(src, false);
  assert.doesNotMatch(off, /data-wd-badge|AI 生成|<style>/);
});

test("frameWrapper loads the page by escaped src in a sandbox without allow-same-origin", () => {
  const out = frameWrapper({ title: "T <x>", lang: "zh", src: `https://app.test/doc?t=a"b&c=1` });
  const sb = /sandbox="([^"]*)"/.exec(out)![1];
  assert.equal(sb, "allow-scripts allow-popups allow-popups-to-escape-sandbox");
  assert.doesNotMatch(out, /allow-same-origin|srcdoc/);
  assert.match(out, /<iframe id="wd-frame" [^>]*src="https:\/\/app\.test\/doc\?t=a&quot;b&amp;c=1"/);
  assert.match(out, /<title>T &lt;x&gt;<\/title>/);
  assert.match(out, /<html lang="zh">/);
  assert.match(out, /style="position:fixed;inset:0;width:100%;height:100%;border:0"/);
  assert.match(out, /<body style="margin:0;overflow:hidden">/);
});

test("frameWrapper checks message source, dispatches scroll only, includes head", () => {
  const out = frameWrapper({ title: "t", lang: "en", src: "https://app.test/doc", head: `<script id="trk"></script>` });
  assert.match(out, /e\.source!==[a-z]+\.contentWindow/);
  assert.match(out, /wd:scroll/);
  assert.match(out, /isFinite/);
  assert.match(out, /d\.p<0\|\|d\.p>100/);
  assert.match(out, /new CustomEvent\("webdeck:scroll",\{detail:\{p:d\.p\}\}\)/);
  assert.doesNotMatch(out, /webdeck:slidechange/, "the tracker reports the first enter itself");
  assert.match(out, /<script id="trk"><\/script><\/head>/);
});

test("long hostile inputs finish quickly", () => {
  const inputs = [
    "<!--a-->".repeat(5000) + "<p>",
    "<img data-wd-img=\"a\" ".repeat(5000),
    `<img data-wd-img="a"${" ".repeat(50000)}x>`,
    `<img data-wd-img="a" data-wd-ai${"\t".repeat(50000)}/x>`,
  ];
  for (const src of inputs) {
    for (const badges of [false, true]) {
      const t = Date.now();
      doc(src, badges);
      assert.ok(Date.now() - t < 200, `slow on ${JSON.stringify(src.slice(0, 24))}: ${Date.now() - t}ms`);
    }
  }
});

test("a stored image imageUrl declines keeps no src at all", () => {
  const out = pageDocument(`<img data-wd-img="x" src="https://evil.test/a.png" alt="a">`, () => null, { badges: true });
  assert.match(out, /<img data-wd-img="x" alt="a">/);
  assert.doesNotMatch(out, /evil\.test|src=|<span/);
});

test("wrapperCsp lets the wrapper frame only the app origin and run its own inline scripts", () => {
  const csp = wrapperCsp("https://app.test");
  const dir = (name: string) => csp.split("; ").find((d) => d.startsWith(name + " "));
  assert.equal(dir("frame-src"), "frame-src https://app.test");
  assert.equal(dir("default-src"), "default-src 'none'");
  assert.equal(dir("script-src"), "script-src 'unsafe-inline'");
  assert.equal(dir("connect-src"), "connect-src 'self'");
  assert.equal(dir("base-uri"), "base-uri 'none'");
});

test("the reporter goes before a </BODY> even after a dotted capital I", () => {
  const out = doc(`<p>${"İ".repeat(10)}</p></BODY></HTML>`);
  assert.ok(out.endsWith("</script></BODY></HTML>"), out.slice(-40));
});

/** Runs the scripts pageDocument injects against a stub document at `href`, and returns its click handler. */
function clickHandler(href: string) {
  const out = doc(`<body></body>`);
  const script = /<script>([\s\S]*?)<\/script>/.exec(out)![1];
  let click: ((e: unknown) => void) | undefined;
  const document = { addEventListener: (type: string, fn: (e: unknown) => void, capture: unknown) => { if (type === "click") { assert.equal(capture, true); click = fn; } } };
  vm.runInNewContext(script, { document, location: { href }, URL, addEventListener() {}, parent: { postMessage() {} } });
  assert.ok(click, "a click handler is installed");
  return click!;
}

function anchor(hrefAttr: string) {
  const attrs: Record<string, string> = { href: hrefAttr };
  const a = { getAttribute: (n: string) => attrs[n] ?? null, setAttribute: (n: string, v: string) => { attrs[n] = v; }, closest: (sel: string) => (sel === "a[href]" ? a : null) };
  return { a, attrs };
}

test("links that leave the page open in a new tab; same-page # links stay", () => {
  const click = clickHandler("https://app.test/api/pages/doc/tok");
  for (const href of ["https://example.com/x", "/elsewhere", "other.html#top", "mailto:a@b.c"]) {
    const { a, attrs } = anchor(href);
    click({ target: a });
    assert.equal(attrs.target, "_blank", href);
    assert.equal(attrs.rel, "noopener", href);
  }
  for (const href of ["#pricing", "#", "javascript:void(0)"]) {
    const { a, attrs } = anchor(href);
    click({ target: a });
    assert.equal(attrs.target, undefined, href);
  }
  click({ target: { closest: () => null } });
});
