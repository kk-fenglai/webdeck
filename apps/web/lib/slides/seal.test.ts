import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDeck } from "@webdeck/deck";
import { themeCss } from "@webdeck/deck/theme-css";
import { newNonce, sealSlides } from "./seal";
import { protectHtml } from "./sharing";

const build = (markdown: string) => buildDeck(markdown, { for: "studio", meta: { title: "</head><script>1</script>", theme: "vault" }, themeCss }).html;
/** The scripts that may run, by what they start with. */
const allowed = (html: string, nonce: string) => html.split(`<script nonce="${nonce}">`).slice(1).map((s) => s.trim().slice(0, 12));

test("Allpage's scripts carry the nonce and nothing people wrote does, whatever it looks like", () => {
  for (const written of [
    "<script>alert(1)</script>",
    "</section>\n</main>\n<script>alert(1)</script>",
    '<main class="wd-deck">\n</main>\n<script>alert(1)</script>',
    "<head><script>alert(1)</script></head>",
    '<script src="https://a.example/x.js" a="',
    "<!-- <script>alert(1)</script>",
  ]) {
    const nonce = newNonce();
    const html = sealSlides(protectHtml(build(`# One\n\n${written}\n\n---\n\n## Two`), { viewOnly: true, watermark: null }), nonce);
    assert.deepEqual(allowed(html, nonce), ['["contextmen', "/* Allpage r"], written);
    assert.ok(!html.includes(`${nonce}">alert`), written);
  }
});

test("the policy is the first thing in the head and names no other source of scripts", () => {
  const html = sealSlides(build("# One"), "abc");
  const policy = html.match(/^<!DOCTYPE html>\n<html [^>]*>\n<head><meta http-equiv="Content-Security-Policy" content="([^"]*)">/)?.[1];
  assert.ok(policy);
  assert.equal(policy.match(/script-src [^;]*/)?.[0], "script-src 'nonce-abc'");
  for (const closed of ["default-src 'none'", "form-action 'none'", "base-uri 'none'"]) assert.ok(policy.includes(closed), closed);
  assert.doesNotMatch(policy, /connect-src|frame-src|object-src/, "these fall back to 'none'");
});

test("HTML the builder did not make runs no script", () => {
  const html = sealSlides("<pre>bad <script>1</script></pre>", "abc");
  assert.match(html, /^<meta http-equiv="Content-Security-Policy" content="[^"]*script-src 'none'">/);
  assert.ok(!html.includes("abc"));
});

test("every document gets a nonce of its own", () => {
  const many = new Set(Array.from({ length: 100 }, newNonce));
  assert.equal(many.size, 100);
  for (const n of many) assert.match(n, /^[0-9a-f]{32}$/);
});
