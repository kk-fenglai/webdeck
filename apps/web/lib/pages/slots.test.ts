import { test } from "node:test";
import assert from "node:assert/strict";
import { aiImageIds, mapStoredImages, allImageIds, fillSlots, findSlots } from "./slots";

const PAGE = `<h1>x</h1><img data-wd-gen="a &quot;red&quot; fox &amp; hen" data-wd-aspect="4:3" alt="fox" class="hero"><p>t</p><img alt="logo" data-wd-file="f-1">`;

test("findSlots returns gen and file slots in document order", () => {
  const s = findSlots(PAGE);
  assert.equal(s.length, 2);
  assert.deepEqual([s[0].index, s[0].kind, s[1].index, s[1].kind], [0, "gen", 1, "file"]);
  assert.deepEqual(s[0].kind === "gen" && [s[0].prompt, s[0].aspect], ['a "red" fox & hen', "4:3"]);
  assert.equal(s[1].kind === "file" && s[1].fileId, "f-1");
});

test("unknown or missing aspect becomes 16:9", () => {
  const s = findSlots(`<img data-wd-gen="a" data-wd-aspect="2:1"><img data-wd-gen='b'>`);
  assert.deepEqual(s.map((x) => x.kind === "gen" && x.aspect), ["16:9", "16:9"]);
});

test("fillSlots replaces only given slots and keeps other attributes", () => {
  const out = fillSlots(PAGE, new Map([[1, { imageId: "img-2", ai: false }]]));
  assert.ok(out.includes(`data-wd-gen="a &quot;red&quot; fox &amp; hen"`));
  assert.ok(out.includes(`<img alt="logo" data-wd-img="img-2">`) || /<img[^>]*data-wd-img="img-2"[^>]*alt="logo"|<img[^>]*alt="logo"[^>]*data-wd-img="img-2"/.test(out));
  assert.ok(!out.includes("data-wd-file"));
  assert.ok(!out.includes("data-wd-ai"));
});

test("filled AI slot has data-wd-ai, drops placeholder attrs and src", () => {
  const out = fillSlots(`<img src="x.png" data-wd-gen="p" data-wd-aspect="1:1" alt="a" class="c">`, new Map([[0, { imageId: "i1", ai: true }]]));
  assert.match(out, /data-wd-img="i1"/);
  assert.match(out, /data-wd-ai/);
  assert.match(out, /alt="a"/);
  assert.match(out, /class="c"/);
  assert.doesNotMatch(out, /data-wd-gen|data-wd-aspect|src=/);
});

test("aiImageIds lists only AI images, allImageIds all", () => {
  const html = `<img data-wd-img="a" data-wd-ai alt=""><img data-wd-img="b" alt=""><img data-wd-img="a" data-wd-ai>`;
  assert.deepEqual(aiImageIds(html), ["a"]);
  assert.deepEqual(allImageIds(html), ["a", "b"]);
});

test("mapStoredImages rewrites only stored image tags and reports ai", () => {
  const html = `<img src="x.png"><img data-wd-img="a" data-wd-ai alt="">`;
  const out = mapStoredImages(html, (i) => `[${i.id}:${i.ai}]`);
  assert.equal(out, `<img src="x.png">[a:true]`);
});

test("fillSlots drops a self-closing slash and stays fast on long trailing whitespace", () => {
  assert.equal(fillSlots(`<img data-wd-file="f" alt="a" />`, new Map([[0, { imageId: "i", ai: false }]])), `<img data-wd-img="i" alt="a">`);
  const t = Date.now();
  fillSlots(`<img data-wd-file="f"${" ".repeat(50000)}x>`, new Map([[0, { imageId: "i", ai: false }]]));
  assert.ok(Date.now() - t < 200, `${Date.now() - t}ms`);
});
