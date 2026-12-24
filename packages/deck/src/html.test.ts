import test from "node:test";
import assert from "node:assert/strict";
import { stripComments } from "./html";

test("comments go, as a browser reads them", () => {
  for (const [html, want] of [
    ["a<!-- x -->b<!-- y\n -->c", "abc"],
    ["a<!-->b<!--->c<!----->d<!-- x --!>e", "abcde"],
    ["<p>a</p><!-- open <p>b</p>", "<p>a</p>"],
    ['<a title="<!-- x -->">b</a><!-- > -->', '<a title="<!-- x -->">b</a>'],
    ["<p a='>'>it's<!-- x --></p>", "<p a='>'>it's</p>"],
    ["<script>a = '<!-- x -->'</SCRIPT ><!-- y -->z", "<script>a = '<!-- x -->'</SCRIPT >z"],
    ["<textarea><!-- x --></textarea><style><!-- y --></style>", "<textarea><!-- x --></textarea><style><!-- y --></style>"],
    ["<pre>&lt;!-- x --&gt;</pre> 1 < 2 <!doctype html>", "<pre>&lt;!-- x --&gt;</pre> 1 < 2 <!doctype html>"],
  ]) assert.equal(stripComments(html), want);
});

test("long hostile input finishes quickly", () => {
  for (const html of ["<!--".repeat(20000), "<!-- --> ".repeat(20000), '<a b="'.repeat(20000), "<script>".repeat(20000), "<script></script>".repeat(10000)]) {
    const t = Date.now();
    stripComments(html);
    assert.ok(Date.now() - t < 200, `slow on ${html.slice(0, 20)}: ${Date.now() - t}ms`);
  }
});
