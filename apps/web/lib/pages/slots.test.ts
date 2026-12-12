import { test } from "node:test";
import assert from "node:assert/strict";
import { mapStoredImages, allImageIds, fillSlots, findSlots } from "./slots";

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
  const out = fillSlots(PAGE, new Map([[1, "img-2"]]));
  assert.ok(out.includes(`data-wd-gen="a &quot;red&quot; fox &amp; hen"`));
  assert.ok(out.includes(`<img data-wd-img="img-2" alt="logo">`), out);
  assert.ok(!out.includes("data-wd-file"));
});

test("a filled slot drops the placeholder attributes and src, keeps the rest", () => {
  const out = fillSlots(`<img src="x.png" data-wd-gen="p" data-wd-aspect="1:1" alt="a" class="c">`, new Map([[0, "i1"]]));
  assert.equal(out, `<img data-wd-img="i1" alt="a" class="c">`);
});

test("a quoted > does not end the tag", () => {
  const gen = `<img data-wd-gen="chart: growth > 20%" data-wd-aspect="4:3" alt="g">`;
  assert.deepEqual(findSlots(gen).map((s) => s.kind === "gen" && s.prompt), ["chart: growth > 20%"]);
  assert.equal(fillSlots(gen, new Map([[0, "i1"]])), `<img data-wd-img="i1" alt="g">`);
  const stored = `<p>x</p><img data-wd-img="abc" alt='a > b' class="hero"><p>y</p>`;
  assert.deepEqual(allImageIds(stored), ["abc"]);
  assert.equal(mapStoredImages(stored, (i) => `[${i.id}|${i.tag}]`), `<p>x</p>[abc|<img data-wd-img="abc" alt='a > b' class="hero">]<p>y</p>`);
});

test("an attribute name inside another attribute's value is not an attribute", () => {
  assert.deepEqual(findSlots(`<img alt=" data-wd-gen=fake" src="a.png">`), []);
  assert.deepEqual(allImageIds(`<img title='x data-wd-img="evil"' data-wd-img="real">`), ["real"]);
  const out = fillSlots(`<img alt="keep src=no data-wd-aspect=1:1" data-wd-file="f">`, new Map([[0, "i"]]));
  assert.equal(out, `<img data-wd-img="i" alt="keep src=no data-wd-aspect=1:1">`);
});

test("allImageIds lists each stored image once", () => {
  assert.deepEqual(allImageIds(`<img data-wd-img="a" alt=""><img data-wd-img="b" alt=""><img DATA-WD-IMG="a">`), ["a", "b"]);
});

test("mapStoredImages rewrites only stored image tags", () => {
  const out = mapStoredImages(`<img src="x.png"><img data-wd-img="a" alt="">`, (i) => `[${i.id}]`);
  assert.equal(out, `<img src="x.png">[a]`);
});

test("fillSlots drops a self-closing slash and stays fast on long trailing whitespace", () => {
  assert.equal(fillSlots(`<img data-wd-file="f" alt="a" />`, new Map([[0, "i"]])), `<img data-wd-img="i" alt="a">`);
  const t = Date.now();
  fillSlots(`<img data-wd-file="f"${" ".repeat(50000)}x>`, new Map([[0, "i"]]));
  assert.ok(Date.now() - t < 200, `${Date.now() - t}ms`);
});

test("long hostile tags finish quickly", () => {
  const inputs = [
    `<img a="`.repeat(8000),
    `<img a='x' b="`.repeat(4000) + ">",
    `<img data-wd-gen="${">".repeat(50000)}`,
    `<img data-wd-gen=${"=".repeat(50000)}>`,
    `<img ${"a=".repeat(25000)}>`,
    `<img${" data-wd-img".repeat(5000)}>`,
  ];
  for (const html of inputs) {
    const t = Date.now();
    findSlots(html);
    fillSlots(html, new Map([[0, "i"]]));
    mapStoredImages(html, () => "");
    assert.ok(Date.now() - t < 200, `slow on ${JSON.stringify(html.slice(0, 24))}: ${Date.now() - t}ms`);
  }
});
