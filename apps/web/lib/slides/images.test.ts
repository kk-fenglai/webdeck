import "../connector/test-env";
process.env.AUTH_SECRET ||= "test-auth-secret-for-slide-images";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { verifyImageToken } from "../pages/image-url";
import { hydrateSlideImages, stripFileSlots } from "../pages/slots";
import { hydrateDeckHtml, inlineDeckImages, pdfDeckImages, PDF_IMAGE_HOST, type SlideImageIo } from "./images";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

function mockIo(rows: { deckId: string; id: string; key: string; mime: string; data?: Uint8Array }[]): SlideImageIo {
  return {
    async ownedImages(deckId, ids) {
      return rows
        .filter((r) => r.deckId === deckId && (!ids || ids.includes(r.id)))
        .map(({ id, key, mime }) => ({ id, key, mime }));
    },
    async readObject(key) {
      const hit = rows.find((r) => r.key === key);
      return hit?.data ? { data: hit.data, mime: hit.mime } : null;
    },
  };
}

test("hydrateSlideImages injects src for mapped ids and can strip internal attributes", () => {
  const html = '<section><img data-wd-img="img-1" alt="产品"><img data-wd-img="other" alt="未授权"></section>';
  const out = hydrateSlideImages(html, { "img-1": "https://example.test/api/pages/img/tok1" }, { stripNotes: true });
  assert.match(out, /src="https:\/\/example\.test\/api\/pages\/img\/tok1"/);
  assert.doesNotMatch(out, /data-wd-img="img-1"/);
  assert.doesNotMatch(out, /data-wd-img="other"/);
  // unowned image stays without src
  assert.match(out, /<img data-wd-img="" alt="未授权">/);
});

test("hydrateDeckHtml only signs images owned by the deck and binds pub id when provided", async () => {
  const io = mockIo([
    { deckId: "deck-1", id: "own-1", key: "org/page-images/own-1", mime: "image/jpeg" },
    { deckId: "deck-2", id: "foreign-1", key: "org/page-images/foreign-1", mime: "image/jpeg" },
  ]);
  const html = '<img data-wd-img="own-1" alt="A"><img data-wd-img="foreign-1" alt="B">';
  const out = await hydrateDeckHtml(html, "deck-1", { pub: "pub-99", stripNotes: true, now: 1_700_000_000_000 }, io);
  const m = out.match(/\/api\/pages\/img\/([^"]+)/);
  assert.ok(m, `expected signed image url in ${out}`);
  const claim = await verifyImageToken(m[1], 1_700_000_000_000);
  assert.equal(claim?.id, "own-1");
  assert.equal(claim?.pub, "pub-99");
  assert.doesNotMatch(out, /foreign-1/);
  assert.match(out, /<img data-wd-img="" alt="B">/);
});

test("inlineDeckImages embeds owned raster photos as base64 data URLs", async () => {
  const io = mockIo([
    { deckId: "deck-1", id: "own-1", key: "org/page-images/own-1", mime: "image/jpeg", data: JPEG },
    { deckId: "deck-1", id: "bad-svg", key: "org/page-images/bad-svg", mime: "image/svg+xml", data: new Uint8Array([60, 115, 118, 103, 62]) },
  ]);
  const out = await inlineDeckImages('<img data-wd-img="own-1" alt="A"><img data-wd-img="bad-svg" alt="SVG">', "deck-1", { stripNotes: true }, io);
  const expected = `data:image/jpeg;base64,${Buffer.from(JPEG).toString("base64")}`;
  assert.ok(out.includes(`src="${expected}"`), `expected inline data URL in ${out}`);
  assert.doesNotMatch(out, /image\/svg\+xml/);
});

test("pdfDeckImages serves owned photos via page-images.invalid without calling baseLoader", async () => {
  const io = mockIo([
    { deckId: "deck-1", id: "own-1", key: "org/page-images/own-1", mime: "image/jpeg", data: JPEG },
  ]);
  const externalSeen: string[] = [];
  const { html, loadPicture } = await pdfDeckImages(
    '<img data-wd-img="own-1" alt="A"><img data-wd-img="foreign" alt="B">',
    "deck-1",
    async (url) => { externalSeen.push(url); return { data: new Uint8Array([1]), type: "image/png" }; },
    {},
    io,
  );
  assert.ok(html.includes(`src="${PDF_IMAGE_HOST}own-1"`));
  assert.doesNotMatch(html, /data-wd-img="own-1"/);

  const own = await loadPicture(`${PDF_IMAGE_HOST}own-1`);
  assert.deepEqual(own, { data: JPEG, type: "image/jpeg" });
  assert.equal(await loadPicture(`${PDF_IMAGE_HOST}foreign`), null);
  assert.deepEqual(externalSeen, []);

  const ext = await loadPicture("https://cdn.example.com/logo.png");
  assert.equal(ext?.type, "image/png");
  assert.deepEqual(externalSeen, ["https://cdn.example.com/logo.png"]);
});

test("all slide HTML exit points hydrate stored slide photos", () => {
  const root = join(process.cwd(), "apps/web");
  const checks: [string, RegExp][] = [
    ["lib/reader-page.ts", /hydrateDeckHtml/],
    ["app/api/decks/[id]/preview/route.ts", /hydrateDeckHtml[\s\S]*inlineDeckImages|inlineDeckImages[\s\S]*hydrateDeckHtml/],
    ["app/api/decks/[id]/pdf/route.ts", /pdfDeckImages/],
    ["app/api/projects/[id]/cover/route.ts", /hydrateDeckHtml/],
    ["components/slides-studio.tsx", /hydrateSlideImages/],
  ];
  for (const [rel, pattern] of checks) {
    const src = readFileSync(join(root, rel), "utf8");
    assert.match(src, pattern, `${rel} must hydrate slide images`);
  }
});

test("runtime CSS keeps .slide img max-height: 100% and enforces a legible min-height for data-wd-img in 16:9 and print modes", () => {
  const root = join(import.meta.dirname, "../../../..");
  const css = readFileSync(join(root, "runtime/webdeck.css"), "utf8");
  const generated = readFileSync(join(root, "packages/deck/src/runtime.generated.ts"), "utf8");
  assert.match(css, /\.slide img\s*\{\s*max-width:\s*100%;\s*max-height:\s*100%;\s*border-radius:\s*12px;\s*\}/);
  assert.doesNotMatch(css, /\.slide\.center img\s*\{/);

  // 16:9 modes must shrink photos to remaining space, but never below a legible min-height (so text-heavy slides overflow to scroll/next PDF page instead of crushing photos to 0px).
  const screenRule = css.match(/body:not\(\.wd-web\)\s+\.slide\s+img\[data-wd-img\]\s*\{([^}]*)\}/);
  assert.ok(screenRule, "expected body:not(.wd-web) .slide img[data-wd-img] rule");
  assert.match(screenRule[1], /flex:\s*0 1 auto;/);
  assert.match(screenRule[1], /max-height:\s*100%;/);
  const screenMin = screenRule[1].match(/min-height:\s*(\d+)px;/);
  assert.ok(screenMin && Number(screenMin[1]) >= 160, `expected legible min-height >= 160px on screen 16:9 photo, got: ${screenRule[1]}`);

  const printBlock = css.match(/@media print\s*\{[\s\S]*?\.slide\s+img\[data-wd-img\]\s*\{([^}]*)\}/);
  assert.ok(printBlock, "expected @media print .slide img[data-wd-img] rule");
  assert.match(printBlock[1], /flex:\s*0 1 auto;/);
  const printMin = printBlock[1].match(/min-height:\s*(\d+)px;/);
  assert.ok(printMin && Number(printMin[1]) >= 160, `expected legible min-height >= 160px on print photo, got: ${printBlock[1]}`);

  // When a text-heavy slide overflows into scrollable present mode (.wd-long), the photo must not stay squished and split rows must remain scrollable.
  assert.match(css, /body\.wd-present\s+\.slide\.wd-long\s+img\[data-wd-img\]\s*\{[^}]*flex-shrink:\s*0;/);
  assert.match(css, /body:not\(\.wd-web\)\s+\.slide:not\(\.wd-long\)\.split:has\(img\[data-wd-img\]\)/);

  assert.match(css, /body\.wd-web \.slide img\[data-wd-img\]\s*\{[^}]*max-height:\s*520px;/);
  assert.ok(generated.includes(`min-height: ${screenMin[1]}px;`), "runtime.generated.ts must be rebuilt from runtime/webdeck.css");
  assert.ok(generated.includes("body.wd-present .slide.wd-long img[data-wd-img]"), "runtime.generated.ts must include .wd-long photo rule");
});

test("stripFileSlots removes unfilled data-wd-file tags without touching stored or plain images", () => {
  const input = '## 产品\n\n<img data-wd-file="big-1" alt="超大图片">\n\n<img data-wd-img="ok-1" alt="已保存">\n\n<img src="https://example.com/a.png" alt="外链">';
  const out = stripFileSlots(input);
  assert.doesNotMatch(out, /data-wd-file|超大图片/);
  assert.match(out, /data-wd-img="ok-1"/);
  assert.match(out, /https:\/\/example\.com\/a\.png/);
});
