import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DICT, dictConflicts } from "./index";
import { makeT } from "../core";
import { THEME_TAGLINES } from "../../ui/theme-taglines";

test("no key has two different English translations", () => assert.deepEqual(dictConflicts(), []));

test("every theme is described in both languages", () => {
  for (const zh of Object.values(THEME_TAGLINES)) assert.ok(DICT[zh] && !/[一-鿿]/.test(DICT[zh]), zh);
});

test("every Chinese t() string in the app has English", () => {
  const web = fileURLToPath(new URL("../../../", import.meta.url));
  const files = execFileSync("git", ["ls-files", "app", "components", "lib"], { cwd: web, encoding: "utf8" }).split("\n")
    .filter((f) => /\.tsx?$/.test(f) && !f.includes("/i18n/dict/") && !f.endsWith(".test.ts"));
  const missing = files.flatMap((f) => [...readFileSync(web + f, "utf8").matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)]
    .map((m) => m[1]).filter((key) => /[一-鿿]/.test(key) && !DICT[key]).map((key) => `${f}: ${key}`));
  assert.deepEqual(missing, []);
});

test("slides-studio Advanced hint placeholders follow UI language", () => {
  const studio = readFileSync(new URL("../../../components/slides-studio.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(studio, />\[\[待补充: E0 认证\]\]</, "placeholder must go through t()");
  assert.doesNotMatch(studio, /\{"\{\{src: 目录\.pdf p\.12\}\}"\}/, "source chip example must go through t()");
  const en = makeT("en"), zh = makeT("zh");
  assert.doesNotMatch(en("[[待补充: E0 认证]]"), /[\u4e00-\u9fff]/);
  assert.match(en("[[待补充: E0 认证]]"), /^\[\[To confirm: .+\]\]$/);
  assert.equal(zh("[[待补充: E0 认证]]"), "[[待补充: E0 认证]]");
  assert.doesNotMatch(en("{{src: 目录.pdf p.12}}"), /[\u4e00-\u9fff]/);
  assert.match(en("{{src: 目录.pdf p.12}}"), /^\{\{src: .+\}\}$/);
  assert.equal(zh("{{src: 目录.pdf p.12}}"), "{{src: 目录.pdf p.12}}");
});

test("English count strings use singular for 1 and plural otherwise", () => {
  const en = makeT("en"), zh = makeT("zh");
  const cases: [string, Record<string, number>, string, string][] = [
    ["{n} 次", { n: 0 }, "0 views", "0 次"],
    ["{n} 次", { n: 1 }, "1 view", "1 次"],
    ["{n} 次", { n: 2 }, "2 views", "2 次"],
    ["已发布 · 打开 {n} 次", { n: 0 }, "Published · 0 opens", "已发布 · 打开 0 次"],
    ["已发布 · 打开 {n} 次", { n: 1 }, "Published · 1 open", "已发布 · 打开 1 次"],
    ["已发布 · 打开 {n} 次", { n: 5 }, "Published · 5 opens", "已发布 · 打开 5 次"],
    ["已写 {n} 字", { n: 1 }, "1 character so far", "已写 1 字"],
    ["已写 {n} 字", { n: 42 }, "42 characters so far", "已写 42 字"],
    ["{n} 台设备", { n: 1 }, "1 device", "1 台设备"],
    ["{n} 台设备", { n: 3 }, "3 devices", "3 台设备"],
    ["{n} 页", { n: 1 }, "1 slide", "1 页"],
    ["{n} 页", { n: 4 }, "4 slides", "4 页"],
    ["已写好 {n} 页", { n: 1 }, "1 slide written", "已写好 1 页"],
    ["已写好 {n} 页", { n: 3 }, "3 slides written", "已写好 3 页"],
    ["已取出 {n} 个数字、{m} 张图表", { n: 1, m: 1 }, "1 number and 1 chart taken", "已取出 1 个数字、1 张图表"],
    ["已取出 {n} 个数字、{m} 张图表", { n: 2, m: 3 }, "2 numbers and 3 charts taken", "已取出 2 个数字、3 张图表"],
    ["PDF 已导出。有 {n} 页放不下，接着印到了下一页。", { n: 1 }, "PDF exported. 1 slide did not fit and continues on the next page.", "PDF 已导出。有 1 页放不下，接着印到了下一页。"],
    ["PDF 已导出。有 {n} 页放不下，接着印到了下一页。", { n: 2 }, "PDF exported. 2 slides did not fit and continue on the next page.", "PDF 已导出。有 2 页放不下，接着印到了下一页。"],
    ["有 {n} 页放不下。点一下看是哪几页。", { n: 1 }, "1 slide does not fit. Click to see which.", "有 1 页放不下。点一下看是哪几页。"],
    ["有 {n} 页放不下。点一下看是哪几页。", { n: 5 }, "5 slides do not fit. Click to see which.", "有 5 页放不下。点一下看是哪几页。"],
    ["一键同步 {n} 个过期版本", { n: 1 }, "Re-translate 1 outdated version", "一键同步 1 个过期版本"],
    ["一键同步 {n} 个过期版本", { n: 2 }, "Re-translate 2 outdated versions", "一键同步 2 个过期版本"],
    ["{n} 个工作表", { n: 1 }, "1 sheet", "1 个工作表"],
    ["{n} 个工作表", { n: 2 }, "2 sheets", "2 个工作表"],
    ["{n} 张卡片", { n: 1 }, "1 card", "1 张卡片"],
    ["{n} 张卡片", { n: 2 }, "2 cards", "2 张卡片"],
    ["{n} 页@file", { n: 1 }, "1 page", "1 页"],
    ["{n} 页@file", { n: 2 }, "2 pages", "2 页"],
    ["{n} 个参数", { n: 1 }, "1 spec", "1 个参数"],
    ["{n} 个参数", { n: 2 }, "2 specs", "2 个参数"],
    ["共 {n} 份幻灯片", { n: 1 }, "1 slide deck overall", "共 1 份幻灯片"],
    ["共 {n} 份幻灯片", { n: 2 }, "2 slide decks overall", "共 2 份幻灯片"],
    ["已画好 {n} 张，共 {m} 张", { n: 1, m: 1 }, "1 of 1 image drawn", "已画好 1 张，共 1 张"],
    ["已画好 {n} 张，共 {m} 张", { n: 1, m: 3 }, "1 of 3 images drawn", "已画好 1 张，共 3 张"],
  ];
  for (const [key, vars, wantEn, wantZh] of cases) {
    assert.equal(en(key, vars), wantEn, `en ${key} ${JSON.stringify(vars)}`);
    assert.equal(zh(key, vars), wantZh, `zh ${key} ${JSON.stringify(vars)}`);
  }
});
