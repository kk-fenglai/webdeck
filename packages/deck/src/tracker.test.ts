import { test } from "node:test";
import assert from "node:assert/strict";
import { trackerScript } from "./tracker";

test("tracker raises maxScroll from webdeck:scroll, capped at 100", () => {
  const s = trackerScript({ endpoint: "/p/s/visit", visit: "pass", version: 1 });
  assert.match(s, /addEventListener\("webdeck:scroll",function\(e\)\{[^}]*Math\.min\(100,p\)/);
});

test("a config value cannot close the tracker's script element", () => {
  const s = trackerScript({ endpoint: "/p/s/visit", version: 1, visit: "</script><script>alert(1)</script>" });
  assert.equal(s.match(/<\/script>/gi)?.length, 1, "only the tracker's own closing tag");
  assert.ok(s.includes("\\u003c/script>"));
});
