import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDeck } from "./markdown";
import { RUNTIME_CSS } from "./runtime.generated";
import { themeCss } from "./theme-css";
import { coverTone, DEFAULT_THEME, needsDarkText, splitThemeCss, themeIndex, themesByFormality } from "./themes";

test("the metadata module carries no CSS", () => {
  const src = readFileSync(new URL("./themes.generated.ts", import.meta.url), "utf8");
  assert.ok(!src.includes("data-theme="));
});

test("themeCss returns the theme's own rules", () => {
  assert.ok(themeCss("signal").includes('[data-theme="signal"]'));
  assert.equal(themeCss("nope"), themeCss(DEFAULT_THEME));
});

test("a page made with an adapted theme names the holder of its copyright and where it is from", () => {
  const notice = readFileSync(new URL("../../../themes/NOTICE", import.meta.url), "utf8");
  const holder = notice.split("beautiful-html-templates\n---").at(-1)!.match(/^Copyright \(c\) (.+)$/m)![1];
  const adapted = themeIndex.filter((t) => t.source);
  assert.equal(adapted.length, 8);
  for (const { slug } of adapted) {
    const { html } = buildDeck(`---\ntheme: ${slug}\n---\n\n# Title`, { for: "readers", themeCss });
    assert.ok(html.includes(`© ${holder}, MIT License, https://github.com/zarazhangrui/beautiful-html-templates`), slug);
  }
});

test("a cover in a customer's colour gets dark text only where white would be too faint", () => {
  for (const light of ["#ffffff", "#f5d76e", "#F97316", "#fd7", "f5d76e", "FD7", " #f5d76e "]) assert.equal(needsDarkText(light), true, light);
  for (const other of ["#3b82f6", "#1677ff", "#c92a2a", "#1f3a2e", "#000000", "#123", "1f3a2e", "red", "#12345", ""]) assert.equal(needsDarkText(other), false, other);
  const page = (theme: string, primary: string) => buildDeck(`---\ntheme: ${theme}\n---\n\n# Title`, { for: "readers", brand: { primary }, themeCss }).html.match(/<html[^>]*>/)![0];
  assert.ok(page("vault", "#f5d76e").includes('data-cover="pale dark-text" style="--wd-brand:#f5d76e;--wd-brand-link:'));
  assert.ok(page("vault", "#e8590c").includes('data-cover="middle dark-text" '));
  assert.ok(page("vault", "#1f3a2e").includes('data-cover="dark" style="--wd-brand:#1f3a2e;"'));
  assert.ok(!/style=|data-cover/.test(page("light", "#f5d76e")));
});

type Rgb = number[];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const light = (c: Rgb) => c.reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4), 0);
const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** Colours a customer may choose: every hue in steps of 10 degrees, from grey to full, from black to white. */
const BRANDS = Array.from({ length: 36 }, (_, i) => i * 10).flatMap((h) => [0, 0.25, 0.5, 0.75, 1].flatMap((s) => Array.from({ length: 21 }, (_, i) => i / 20).map((l) => {
  const part = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return `#${[0, 8, 4].map((n) => part(n).toString(16).padStart(2, "0")).join("")}`;
})));

test("a link of Vault can be read in any colour a customer may choose, and keeps that colour where it can", () => {
  const link = (primary: string) => { const tag = buildDeck("---\ntheme: vault\n---\n\n# Title", { for: "readers", brand: { primary }, themeCss }).html.match(/<html[^>]*>/)![0]; return tag.match(/--wd-brand-link:(#[0-9a-f]{6});/)?.[1] ?? tag.match(/--wd-brand:(#[0-9a-f]{6});/)![1]; };
  const paper = rgb("#ffffff"), box = paper.map((v) => v * 0.95), at = (c: Rgb) => Math.min(contrast(c, paper), contrast(c, box));
  let kept = 0;
  for (const brand of BRANDS) {
    const is = link(brand);
    assert.ok(at(rgb(is)) >= 3, `${is} for ${brand}: ${at(rgb(is)).toFixed(2)}`);
    if (at(rgb(brand)) >= 3) { assert.equal(is, brand); kept++; }
    else assert.ok(at(rgb(is)) < 3.25, `${is} for ${brand} is darker than it has to be: ${at(rgb(is)).toFixed(2)}`);
  }
  assert.ok(kept > 1000 && kept < BRANDS.length - 1000, `${kept} of ${BRANDS.length} kept`);
});

test("the words on a cover of Vault can be read in any colour a customer may choose, down to its foot", () => {
  for (const brand of BRANDS) {
    const ink = needsDarkText(brand) ? 0 : 255;
    // a sentence is 85 % of the ink; the page number, at the foot and on its own ground of 6 %, is all of it
    for (const [at, part, what] of [[1, 0.85, "a sentence"], [0.78, 0.85, "a sentence at the foot"], [0.78 * 0.94, 1, "the page number"]] as const) {
      const cover = rgb(brand).map((v) => v * at), seen = contrast(cover.map((v) => ink * part + v * (1 - part)), cover);
      assert.ok(seen >= 3, `${what} on ${brand}: ${seen.toFixed(2)}`);
    }
  }
});

test("the colours of a chart on a cover of Vault stand out from any colour a customer may choose", () => {
  const css = themeCss("vault");
  const sets = Object.fromEntries(["dark", "middle", "bright", "light", "pale"].map((tone) => [tone, [1, 2, 3, 4].map((i) => rgb(css.match(new RegExp(`html\\[data-theme="vault"\\]${tone === "dark" ? "" : `\\[data-cover~="${tone}"\\]`} \\{ --vt-cover-1:[^}]*`))![0].match(new RegExp(`--vt-cover-${i}: (#[0-9a-f]{6});`))![1]))]));
  const met = new Set<string>(), steps = Array.from({ length: 18 }, (_, i) => i * 15);
  for (const r of steps) for (const g of steps) for (const b of steps) {
    const cover = [r, g, b], hex = `#${cover.map((v) => v.toString(16).padStart(2, "0")).join("")}`, tone = coverTone(hex);
    met.add(tone);
    // the foot of a presented cover is 22 % darker
    for (const at of [cover, cover.map((v) => v * 0.78)]) for (const c of sets[tone]) assert.ok(contrast(c, at) >= 3, `${c} on ${hex} (${tone}): ${contrast(c, at).toFixed(2)}`);
  }
  assert.equal(met.size, 5);
});

test("themesByFormality orders formal first and keeps index order within a level", () => {
  assert.deepEqual(themesByFormality().map((t) => t.slug), [
    "signal", "monochrome", "cobalt-grid", "cartesian", "biennale-yellow", "vellum",
    "vault", "emerald-editorial", "blue-professional", "light", "dark",
  ]);
});

/** `always` is false for a rule that needs more than the layout itself: a language, a section's tone, a place among its siblings. */
type Rule = { selector: string; always: boolean; values: Record<string, string> };

function blocks(css: string): { head: string; body: string }[] {
  const found = [];
  for (let at = 0, open; (open = css.indexOf("{", at)) >= 0;) {
    let end = open + 1;
    for (let depth = 1; depth && end < css.length; end++) depth += css[end] === "{" ? 1 : css[end] === "}" ? -1 : 0;
    found.push({ head: css.slice(at, open).split(";").pop()!.trim(), body: css.slice(open + 1, end - 1) });
    at = end;
  }
  return found;
}

const onPhone = (query: string) => query.split(",").some((q) => !/\bprint\b/.test(q)
  && [...q.matchAll(/(min|max)-width:\s*(\d+)px/g)].every(([, bound, px]) => (bound === "min" ? +px <= 390 : +px >= 360)));

/** The rules of a style sheet that can apply on a phone, in their order. */
function phoneRules(css: string, always = true): Rule[] {
  return blocks(css).flatMap(({ head, body }) => {
    if (head.startsWith("@media")) return onPhone(head) ? phoneRules(body, always && !/prefers-|orientation|hover|pointer/.test(head)) : [];
    if (/^@(?:supports|container|layer)/.test(head)) return phoneRules(body, false);
    if (head.startsWith("@")) return [];
    const values = Object.fromEntries(body.split(";").filter((d) => d.includes(":")).map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]));
    return head.split(/,(?![^(]*\))/).map((selector) => ({ selector: selector.trim(), always, values }));
  });
}

const PART = /\.[\w-]+|\[[^\]]*\]|:[\w-]+(?:\([^)]*\))?/g;
const weight = (selector: string) => (selector.match(PART) ?? []).length * 100 + (selector.replace(PART, " ").match(/[a-z]\w*/gi) ?? []).length;

/** Every value `prop` can have on a phone for the element `own` names, whatever the language or the section. */
function phoneValues(rules: Rule[], own: RegExp, prop: string): string[] {
  const hits = rules.flatMap(({ selector, always, values }) => {
    const [, around, last] = selector.replace(/\([^)]*\)/g, "()").match(/^(.*?)([^\s>+~]+)$/)!;
    if (!(prop in values) || !own.test(last) || last.includes("::") || /\.wd-(?:read|present)\b/.test(around)) return [];
    const more = around.replace(/\[data-theme="[^"]*"\]|\.(?:wd-web|wd-deck|wd-frame|slide|split)\b(?!-)|\b(?:html|body|main|section)\b|[\s>]/g, "") + last.replace(/^(?:section|div)?(?:\.(?:slide|split|col)\b(?!-))+/, "");
    const important = values[prop].endsWith("!important");
    return [{ value: values[prop].replace(/\s*!important$/, ""), always: always && !more, weight: weight(selector) + (important ? 1e6 : 0) }];
  }).sort((a, b) => a.weight - b.weight);
  return hits.slice(Math.max(0, hits.map((h) => h.always).lastIndexOf(true))).map((h) => h.value);
}

/** What keeps a column as wide as the screen allows: anything else lets a chart, a table or a line of code widen it, and the whole page with it. */
const KEEPS_WIDTH: [own: RegExp, prop: string, ok: RegExp][] = [
  [/\.split\b(?!-)/, "grid-template-columns", /^minmax\(0(?:px)?, ?1fr\)$/],
  [/\.split\b(?!-)/, "display", /^grid$/],
  [/\.split\b(?!-)/, "justify-items", /^(?:stretch|normal)$/],
  [/\.col\b(?!-)/, "grid-column", /^(?:auto|1|1 \/ -1)$/],
  [/\.col\b(?!-)/, "justify-self", /^(?:auto|stretch|normal)$/],
  [/\.col\b(?!-)/, "min-width", /^(?:auto|0|0px)$/],
  [/\.col\b(?!-)/, "width", /^(?:auto|100%)$/],
  // the short forms set the ones above as well: write those instead
  ...["grid", "grid-template", "place-items"].map((prop): [RegExp, string, RegExp] => [/\.split\b(?!-)/, prop, /^(?!)/]),
  ...["grid-area", "place-self"].map((prop): [RegExp, string, RegExp] => [/\.col\b(?!-)/, prop, /^(?!)/]),
];

test("on a phone no theme lets what is in a column of a split slide widen it", () => {
  const wrong = themeIndex.flatMap(({ slug }) => {
    const [before, after] = splitThemeCss(themeCss(slug));
    const rules = phoneRules((before + RUNTIME_CSS + after).replace(/\/\*[\s\S]*?\*\//g, ""));
    assert.ok(phoneValues(rules, KEEPS_WIDTH[0][0], "grid-template-columns").length, `${slug}: the columns of a split slide are found`);
    return KEEPS_WIDTH.flatMap(([own, prop, ok]) => phoneValues(rules, own, prop).filter((v) => !ok.test(v)).map((v) => `${slug}: ${prop}: ${v}`));
  });
  assert.deepEqual(wrong, []);
});

test("the two themes without colours of their own dash the lines of a chart, and no other does", () => {
  assert.deepEqual(themeIndex.filter((t) => t.dashedLines).map((t) => t.slug).sort(), ["cartesian", "monochrome"]);
});
