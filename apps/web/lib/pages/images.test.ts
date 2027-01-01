import test from "node:test";
import assert from "node:assert/strict";
import { resolveImages, monthStartUtc, MAX_IMAGES_PER_PAGE, MAX_IMAGES_PER_TURN, type ImageIo, type NewPageImage } from "./images";
import { findSlots } from "./slots";

const deck = { id: "deck-1", orgId: "org-1" };
const png = { data: new Uint8Array([1, 2, 3]), mime: "image/png" };

function fakeIo(over: Partial<ImageIo> = {}) {
  const rows: NewPageImage[] = [];
  const puts: { key: string; mime: string }[] = [];
  const prompts: string[] = [];
  const io: ImageIo = {
    generate: async (prompt) => { prompts.push(prompt); return png; },
    readFile: async (orgId, fileId) => (orgId === "org-1" && fileId === "f-mine" ? { data: new Uint8Array([9]), mime: "image/jpeg" } : null),
    put: async (key, _data, mime) => { puts.push({ key, mime }); },
    insertImage: async (row) => { rows.push(row); },
    drawn: async () => 0,
    ...over,
  };
  return { io, rows, puts, prompts };
}

const gen = (p: string) => `<img data-wd-gen="${p}" data-wd-aspect="4:3" alt="">`;
const file = (id: string) => `<img data-wd-file="${id}" alt="">`;
const linked = new Set(["f-mine", "f-other-org"]);
const run = (html: string, io: ImageIo, files: ReadonlySet<string> = linked, generate = true) => resolveImages({ html, deck, userId: "u-1", turnId: "t-1", files, generate, signal: new AbortController().signal }, io);
const imgIds = (html: string) => [...html.matchAll(/data-wd-img="([^"]+)"/g)].map((m) => ({ id: m[1] }));

test("two generated slots and one uploaded file are all filled and stored", async () => {
  const f = fakeIo();
  const r = await run(`<body>${gen("a cat")}${file("f-mine")}${gen("a dog")}</body>`, f.io);
  assert.deepEqual({ generated: r.generated, uploaded: r.uploaded, leftover: r.leftover, failed: r.failed }, { generated: 2, uploaded: 1, leftover: 0, failed: 0 });
  assert.deepEqual(findSlots(r.html), []);
  const placed = imgIds(r.html);
  assert.doesNotMatch(r.html, /data-wd-ai/, "the stored row says how an image was made");
  assert.deepEqual(f.rows.map((row) => row.id).sort(), placed.map((p) => p.id).sort());
  const byId = new Map(f.rows.map((row) => [row.id, row]));
  assert.deepEqual(placed.map((p) => byId.get(p.id)!.source), ["ai", "upload", "ai"]);
  assert.deepEqual(placed.map((p) => byId.get(p.id)!.prompt), ["a cat", null, "a dog"]);
  assert.equal(byId.get(placed[1].id)!.mime, "image/jpeg");
  for (const row of f.rows) {
    assert.equal(row.orgId, "org-1");
    assert.equal(row.deckId, "deck-1");
    assert.equal(row.createdBy, "u-1");
    assert.ok(f.puts.some((p) => p.key === row.key && p.mime === row.mime), "bytes stored under the row's key");
  }
  assert.equal(new Set(f.rows.map((row) => row.key)).size, 3);
});

test("a failed generation leaves its slot in place and is counted", async () => {
  const f = fakeIo({ generate: async (prompt) => { if (prompt === "bad") throw new Error("model down"); return png; } });
  const r = await run(`${gen("good")}${gen("bad")}`, f.io);
  assert.deepEqual({ generated: r.generated, failed: r.failed, leftover: r.leftover }, { generated: 1, failed: 1, leftover: 0 });
  assert.deepEqual(findSlots(r.html).map((s) => s.kind === "gen" && s.prompt), ["bad"]);
  assert.equal(f.rows.length, 1);
});

test(`at most ${MAX_IMAGES_PER_TURN} images are generated per turn; the rest stay as placeholders`, async () => {
  const f = fakeIo();
  const r = await run(Array.from({ length: 9 }, (_, i) => gen(`p${i}`)).join(""), f.io);
  assert.deepEqual({ generated: r.generated, leftover: r.leftover, failed: r.failed }, { generated: 6, leftover: 3, failed: 0 });
  assert.equal(f.prompts.length, 6);
  assert.equal(findSlots(r.html).length, 3);
});

test(`a page gets ${MAX_IMAGES_PER_PAGE} drawn pictures over all its turns, and the person's own ones after that`, async () => {
  const page = `${gen("a")}${gen("b")}${gen("c")}${file("f-mine")}`;
  const counts = async (drawn: number, generate = true) => { const { html, used: _, ...r } = await run(page, fakeIo({ drawn: async () => drawn }).io, linked, generate); return { ...r, empty: findSlots(html).length }; };
  assert.deepEqual(await counts(MAX_IMAGES_PER_PAGE - 3), { generated: 3, uploaded: 1, leftover: 0, over: 0, failed: 0, empty: 0 });
  assert.deepEqual(await counts(MAX_IMAGES_PER_PAGE - 1), { generated: 1, uploaded: 1, leftover: 0, over: 2, failed: 0, empty: 2 });
  assert.deepEqual(await counts(MAX_IMAGES_PER_PAGE + 1), { generated: 0, uploaded: 1, leftover: 0, over: 3, failed: 0, empty: 3 });
  assert.deepEqual(await counts(MAX_IMAGES_PER_PAGE - 1, false), { generated: 0, uploaded: 1, leftover: 1, over: 2, failed: 0, empty: 3 });
});

test("without time to draw, uploads are placed and every drawing is left for later", async () => {
  const f = fakeIo();
  const r = await run(`${gen("a cat")}${file("f-mine")}${gen("a dog")}`, f.io, linked, false);
  assert.deepEqual({ generated: r.generated, uploaded: r.uploaded, leftover: r.leftover, failed: r.failed }, { generated: 0, uploaded: 1, leftover: 2, failed: 0 });
  assert.deepEqual(f.prompts, []);
  assert.deepEqual(findSlots(r.html).map((s) => s.kind === "gen" && s.prompt), ["a cat", "a dog"]);
});

test("a file of another organization is not used", async () => {
  const f = fakeIo();
  const r = await run(file("f-other-org"), f.io);
  assert.deepEqual({ uploaded: r.uploaded, failed: r.failed }, { uploaded: 0, failed: 1 });
  assert.deepEqual(findSlots(r.html).map((s) => s.kind === "file" && s.fileId), ["f-other-org"]);
  assert.equal(f.rows.length, 0);
  assert.equal(f.puts.length, 0);
});

test("a same-org file that is not linked to the page is not read", async () => {
  const reads: string[] = [];
  const f = fakeIo({ readFile: async (_orgId, fileId) => { reads.push(fileId); return { data: new Uint8Array([9]), mime: "image/jpeg" }; } });
  const r = await run(file("f-mine"), f.io, new Set(["f-linked"]));
  assert.deepEqual({ uploaded: r.uploaded, failed: r.failed }, { uploaded: 0, failed: 1 });
  assert.deepEqual(reads, []);
  assert.equal(findSlots(r.html).length, 1);
  assert.equal(f.rows.length + f.puts.length, 0);
});

test("a page without slots is returned unchanged", async () => {
  const f = fakeIo();
  const html = `<img src="https://example.com/a.png">`;
  const r = await run(html, f.io);
  assert.deepEqual(r, { html, generated: 0, uploaded: 0, leftover: 0, over: 0, failed: 0, used: [] });
});

test("a file shown in two slots is stored once", async () => {
  const f = fakeIo();
  const r = await run(`${file("f-mine")}${file("f-mine")}`, f.io);
  assert.equal(r.uploaded, 2);
  assert.equal(f.rows.length, 1);
  assert.deepEqual(imgIds(r.html).map((p) => p.id), [f.rows[0].id, f.rows[0].id]);
});

test("an svg upload is not used", async () => {
  const f = fakeIo({ readFile: async () => ({ data: new Uint8Array([60, 115, 118, 103]), mime: "image/svg+xml" }) });
  const r = await run(file("f-mine"), f.io);
  assert.deepEqual({ uploaded: r.uploaded, failed: r.failed }, { uploaded: 0, failed: 1 });
  assert.equal(findSlots(r.html).length, 1);
  assert.equal(f.puts.length + f.rows.length, 0);
});

test("a generated svg or empty image is not stored", async () => {
  const f = fakeIo({ generate: async (prompt) => (prompt === "svg" ? { data: new Uint8Array([60]), mime: "image/svg+xml" } : { data: new Uint8Array(), mime: "image/png" }) });
  const r = await run(`${gen("svg")}${gen("empty")}`, f.io);
  assert.deepEqual({ generated: r.generated, failed: r.failed }, { generated: 0, failed: 2 });
  assert.equal(findSlots(r.html).length, 2);
  assert.equal(f.puts.length + f.rows.length, 0);
});

test("monthStartUtc is the first instant of the UTC month", () => {
  assert.equal(monthStartUtc(new Date("2026-12-12T08:30:00Z")).toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(monthStartUtc(new Date("2027-01-01T00:00:00Z")).toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(monthStartUtc(new Date("2026-12-31T23:59:59.999Z")).toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(monthStartUtc(new Date("2026-12-31T23:30:00-05:00")).toISOString(), "2027-01-01T00:00:00.000Z");
});

test("drawing reports progress: none done first, then one more per finished drawing, failures included; uploads are not counted", async () => {
  const f = fakeIo({ generate: async (prompt) => { if (prompt === "bad") throw new Error("model down"); return png; } });
  const seen: [number, number][] = [];
  await resolveImages({ html: `${gen("good")}${file("f-mine")}${gen("bad")}`, deck, userId: "u-1", turnId: "t-1", files: linked, generate: true,
    signal: new AbortController().signal, onProgress: (done, total) => seen.push([done, total]) }, f.io);
  assert.deepEqual(seen, [[0, 2], [1, 2], [2, 2]]);
});

test("nothing to draw reports no progress", async () => {
  const seen: unknown[] = [];
  await resolveImages({ html: file("f-mine"), deck, userId: "u-1", turnId: "t-1", files: linked, generate: true,
    signal: new AbortController().signal, onProgress: (...a) => seen.push(a) }, fakeIo().io);
  assert.deepEqual(seen, []);
});

test("each drawn picture in the page says what it took, also when the model did not say", async () => {
  const usage = { input_tokens: 1, output_tokens: 1, cost_micros: 40_000 };
  const f = fakeIo({ generate: async (prompt) => { if (prompt === "bad") throw new Error("model down"); return prompt === "told" ? { ...png, usage } : { ...png, usage: null }; } });
  assert.deepEqual((await run(`${gen("told")}${gen("silent")}${gen("bad")}${file("f-mine")}`, f.io)).used, [usage, null]);
});
