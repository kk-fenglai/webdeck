import { test } from "node:test";
import assert from "node:assert/strict";
import { trackerScript } from "./tracker";

test("tracker raises maxScroll from webdeck:scroll, capped at 100", () => {
  const s = trackerScript({ endpoint: "/api/t", slug: "s", version: 1 });
  assert.match(s, /addEventListener\("webdeck:scroll",function\(e\)\{[^}]*Math\.min\(100,p\)/);
});
