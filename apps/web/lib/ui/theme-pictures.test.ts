import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildDeck, themesByFormality } from "@webdeck/deck";
import { ThemeGrid } from "../../components/theme-grid";

const PUBLIC = new URL("../../public/", import.meta.url);
const options = (brand?: { primary: string; secondary: string }) =>
  renderToStaticMarkup(createElement(ThemeGrid, { value: "light", onPick() {}, brand })).split("<li").slice(1);
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test("every theme in the picker has a picture that is there, or is drawn in its own colours", () => {
  const themes = themesByFormality(), drawn = options();
  assert.equal(drawn.length, themes.length);
  themes.forEach((t, i) => {
    const src = drawn[i].match(/<img[^>]* src="\/([^"]+)"/)?.[1];
    if (src) return assert.ok(existsSync(new URL(src, PUBLIC)), `${t.slug}: ${src} is not in public/`);
    const [bg, accent, fg] = [...drawn[i].matchAll(/(?:background|color):(#[0-9a-f]{6})/gi)].map((m) => m[1]);
    assert.ok(contrast(bg, fg) >= 4.5, `${t.slug}: its name can be read on ${bg}`);
    assert.notEqual(accent, bg, `${t.slug}: the line shows`);
    if (!t.brand) assert.deepEqual({ bg, fg, accent }, { ...t.colors }, `${t.slug}: its own colours`);
  });
});

test("a theme without a picture still shows its name on the tile", () => {
  const i = themesByFormality().findIndex((t) => t.brand);
  assert.equal(options({ primary: "#123456", secondary: "#abcdef" })[i].split("Vault").length - 1, 2, "on the tile and under it");
});

test("the tile of a theme in the brand colour has the text colour its cover has", () => {
  const i = themesByFormality().findIndex((t) => t.brand), { slug } = themesByFormality()[i], seen = new Set<string>();
  for (const primary of ["#ffffff", "#f5d76e", "#F97316", "#e8590c", "#10b981", "#3b82f6", "#1677ff", "#c92a2a", "#1f3a2e", "#000000", "#fd7", "#123", "f5d76e", "1f3a2e"]) {
    const tile = options({ primary, secondary: "#abcdef" })[i].match(/style="color:(#[0-9a-f]{6})"/i)![1];
    const page = buildDeck("# Title", { for: "readers", meta: { theme: slug }, brand: { primary }, themeCss: () => "" }).html, cover = /<html[^>]* data-cover="[a-z]+ dark-text"/.test(page) ? "#000000" : "#ffffff";
    assert.equal(tile, cover, primary);
    seen.add(cover);
  }
  assert.equal(seen.size, 2, "both are tried");
});

test("the colours recorded for a theme are the ones in its CSS", () => {
  const css = readFileSync(new URL("../../../../themes/vellum/theme.css", import.meta.url), "utf8");
  const { bg, fg, accent } = themesByFormality().find((t) => t.slug === "vellum")!.colors;
  for (const c of [bg, fg, accent]) assert.ok(css.includes(c), c);
});

test("a picture that is made is shown", () => {
  const shown = options().flatMap((o) => o.match(/\/themes\/([\w-]+\.jpg)/)?.[1] ?? []).sort();
  assert.deepEqual(shown, readdirSync(new URL("themes/", PUBLIC)).filter((f) => f.endsWith(".jpg")).sort());
});
