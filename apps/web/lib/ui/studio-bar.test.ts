// The studio's top bar on a phone. No browser: the widths of its words are worked out, not measured.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { I18nProvider } from "../../components/i18n";
import { StudioShell } from "../../components/studio/studio-shell";
import { STUDIO_KINDS } from "../studio-kinds";
import { makeT, type Lang } from "../i18n/core";

const router = { refresh() {} } as unknown as AppRouterInstance;
const renderShell = (lang: Lang, kind: "slides" | "page" = "slides") => {
  const t = makeT(lang);
  const panels = STUDIO_KINDS[kind].panels.map((p) => ({ key: p.key, label: t(p.label), body: null }));
  const shell = createElement(StudioShell, { back: { href: "/home", label: "x" }, title: "T", canvas: null, panels, panel: "ai", onPanel() {} });
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router }, createElement(I18nProvider, { lang, timeZone: "UTC", children: shell })));
};
const bar = (lang: Lang) => {
  const html = renderShell(lang);
  return html.slice(html.indexOf("<header"), html.indexOf("</header>"));
};

test("the button that opens the tools says so in words", () => {
  for (const [lang, word] of [["zh", "工具"], ["en", "Tools"]] as const) assert.match(bar(lang).replace(/<[^>]+>/g, " "), new RegExp(word), lang);
});

test("a button of the bar takes at most two lines on a phone, and no word of it more than 64px", () => {
  const room = 64, size = 11; // the longest word makes the button's width (w-min and text-[11px] in studio-shell.tsx), and the title has what is left
  for (const lang of ["zh", "en"] as const) for (const label of ["放映", "发布", "发布更新", "发布设置", "工具"]) {
    const words = makeT(lang)(label).split(" ");
    assert.ok(words.length <= 2, `${label} (${lang}) takes at most two lines`);
    // Inter at weight 600 is about 0.52em a letter in these words, a Chinese character 1em
    for (const w of words) assert.ok(size * [...w].reduce((n, c) => n + (c > "ÿ" ? 1 : 0.55), 0) <= room, `${w} (${lang})`);
  }
});

test("the four tools tabs fit inside the 320px/280px tools panel without horizontal overflow or clipping", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../../app/globals.css"), "utf8");
  const tabsBtnRule = css.match(/\.lang\.studio-tabs\s+button\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.ok(tabsBtnRule, "globals.css defines .lang.studio-tabs button rules so tools tabs fit the panel width");

  const padX = Number(tabsBtnRule.match(/padding:\s*0\s+(\d+(?:\.\d+)?)px/)?.[1] ?? 12);
  const fontSize = Number(tabsBtnRule.match(/font-size:\s*(\d+(?:\.\d+)?)px/)?.[1] ?? 14);
  const chrome = 2 + 6; // 1px border * 2 + 3px padding * 2 on .lang
  const gap = 2;
  const minInner = 280 - 24 - 1; // min tools panel width (280px) minus p-3 (24px) minus border-l (1px)

  for (const lang of ["zh", "en"] as const) {
    const html = renderShell(lang, "slides");
    const toolsLabel = makeT(lang)("工具");
    const groupMatch = html.match(new RegExp(`<div class="([^"]*)" role="group" aria-label="${toolsLabel}">([\\s\\S]*?)</div>`));
    assert.ok(groupMatch, `tools tab group rendered (${lang})`);
    const [, cls, inner] = groupMatch;
    assert.ok(!cls.includes("w-max"), `tools tab group must not use w-max (${lang})`);
    assert.ok(cls.includes("studio-tabs"), `tools tab group uses studio-tabs (${lang})`);

    const labels = [...inner.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]);
    assert.equal(labels.length, 4, `all 4 slides tool tabs rendered (${lang})`);

    // Inter at weight 600: ~0.55em per Latin char, 1em per CJK char
    const textWidth = labels.reduce((sum, label) => sum + fontSize * [...label].reduce((n, c) => n + (c > "ÿ" ? 1 : 0.55), 0), 0);
    const totalWidth = chrome + gap * (labels.length - 1) + labels.length * padX * 2 + textWidth;
    assert.ok(totalWidth <= minInner, `tools tabs (${lang}) estimated ${totalWidth.toFixed(1)}px must fit within ${minInner}px`);
  }
});
