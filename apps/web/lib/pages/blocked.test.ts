import test from "node:test";
import assert from "node:assert/strict";
import { blockedIn, type BlockedKind } from "./blocked";

const page = (body: string, head = "") => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;

test("what the page's frame keeps out is named, with where it comes from", () => {
  const cases: [BlockedKind, string[], string][] = [
    ["script", ["cdn.jsdelivr.net"], page('<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>')],
    ["script", ["cdn.tailwindcss.com"], page("", "<SCRIPT SRC=//cdn.tailwindcss.com></SCRIPT>")],
    ["script", ["esm.sh"], page('<script type="module">import React from "https://esm.sh/react";</script>')],
    ["style", ["cdnjs.cloudflare.com"], page("", '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/a.css">')],
    ["style", ["example.com"], page("", "<style>@import url('https://example.com/a.css');</style>")],
    ["font", ["example.com"], page("", "<style>@font-face{font-family:x;src:url(https://example.com/x.woff2)} p{color:red}</style>")],
    ["font", [], page("", "<style>@font-face{font-family:x;src:url(data:font/woff2;base64,AAAA)}</style>")],
    ["image", ["images.unsplash.com"], page('<img src="https://images.unsplash.com/photo?a=1&amp;b=2">')],
    ["image", ["logo.png"], page('<img alt="" src="images/logo.png">')],
    ["image", ["a.example.com", "b.example.com"], page('<picture><source srcset="https://a.example.com/1.png 1x, https://b.example.com/2.png 2x"></picture>')],
    ["image", ["example.com"], page('<div style="background:url(&quot;https://example.com/b.png&quot;)">x</div>')],
    ["image", ["example.com"], page("", "<style>@font-face{font-family:x;src:url(https://fonts.gstatic.com/x.woff2)} body{background:url(https://example.com/b.png)}</style>")],
    ["media", ["example.com"], page('<video controls><source src="https://example.com/a.mp4"></video>')],
    ["frame", ["www.youtube.com"], page('<iframe src="https://www.youtube.com/embed/x"></iframe>')],
    ["form", [], page('<form action="https://example.com/send"><input></form>')],
    ["request", [], page("<script>fetch('/api').then(r => r.json())</script>")],
    ["storage", [], page('<script>const t = localStorage.getItem("theme");</script>')],
  ];
  for (const [kind, from, html] of cases) assert.deepEqual(blockedIn(html), [{ kind, from }], html);
});

test("a page that brings everything along gets no warning", () => {
  for (const html of [
    page('<h1>Hi</h1><a href="https://example.com">site</a><svg><use href="#i"/></svg><img src="data:image/png;base64,AA,BB"><script>document.title = "x"</script>',
      '<link rel="preconnect" href="https://fonts.gstatic.com"><link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet"><link rel="icon" href="https://example.com/i.ico"><style>@import "https://fonts.googleapis.com/css2?family=Lora"; body{background:url(data:image/svg+xml;utf8,x);mask:url(#m)}</style>'),
    page('<!-- <script src="https://example.com/a.js"></script> --><p>We fetch (and deliver) parcels.</p>'),
    page('<img data-wd-gen="a bicycle" alt="">'),
  ]) assert.deepEqual(blockedIn(html), []);
});

test("each kind is named once, with at most three sources", () => {
  const html = page([1, 2, 3, 4, 1].map((n) => `<img src="https://${n}.example.com/a.png">`).join(""));
  assert.deepEqual(blockedIn(html), [{ kind: "image", from: ["1.example.com", "2.example.com", "3.example.com"] }]);
});

test("a large page made to be slow is read in good time", () => {
  for (const bit of ["<!--", "<style>", "url(", '<img src="', "style='", "@font-face", "@import ", "<script>", " "]) {
    const started = performance.now();
    blockedIn(page(bit.repeat(Math.floor(400_000 / bit.length))));
    assert.ok(performance.now() - started < 3000, bit);
  }
});
