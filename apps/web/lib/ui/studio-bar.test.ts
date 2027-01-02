// The studio's top bar on a phone. No browser: the widths of its words are worked out, not measured.
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { I18nProvider } from "../../components/i18n";
import { StudioShell } from "../../components/studio/studio-shell";
import { makeT, type Lang } from "../i18n/core";

const router = { refresh() {} } as unknown as AppRouterInstance;
const bar = (lang: Lang, extra?: Record<string, unknown>) => {
  const shell = createElement(StudioShell, { back: { href: "/home", label: "x" }, title: "T", canvas: null, panels: [{ key: "ai", label: "AI", body: null }], panel: "ai", onPanel() {}, ...extra } as Parameters<typeof StudioShell>[0]);
  const html = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router }, createElement(I18nProvider, { lang, timeZone: "UTC", children: shell })));
  return html.slice(html.indexOf("<header"), html.indexOf("</header>"));
};

test("the button that opens the tools says so in words", () => {
  for (const [lang, word] of [["zh", "工具"], ["en", "Tools"]] as const) assert.match(bar(lang).replace(/<[^>]+>/g, " "), new RegExp(word), lang);
});

test("editable studio title renders an accessible rename button in both languages; read-only stays plain text", () => {
  const onRename = async () => ({ ok: true as const, fields: { title: "T" } });
  for (const [lang, label, tip] of [
    ["zh", "重命名：T", "点击重命名"],
    ["en", "Rename: T", "Click to rename"],
  ] as const) {
    const editable = bar(lang, { onRename });
    assert.match(editable, new RegExp(`<h1[^>]*>\\s*<button[^>]*aria-label="${label}"[^>]*title="${tip}"`), `editable (${lang})`);
    const readonly = bar(lang);
    const heading = readonly.slice(readonly.indexOf("<h1"), readonly.indexOf("</h1>") + 5);
    assert.doesNotMatch(heading, /<button/, `readonly (${lang}) has no button`);
    assert.doesNotMatch(heading, new RegExp(`${label}|${tip}`), `readonly (${lang}) has no editable affordance`);
  }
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
