import { test } from "node:test";
import assert from "node:assert/strict";
import { grantProblem, grantableLevels, inheritedAccess, linkSettings, protectHtml, publishProblem, watermarkBackground } from "./sharing";
import { buildDeck } from "@webdeck/deck";
import { msg } from "../i18n/errors";
import { DEFAULT_DOC_DEFAULTS, DEFAULT_SPACE_SETTINGS } from "./permissions-core";

const ctx = { docDefaults: DEFAULT_DOC_DEFAULTS, space: DEFAULT_SPACE_SETTINGS };

test("grantProblem: editors may add collaborators up to their own level", () => {
  assert.equal(grantProblem("edit", "edit", false, ctx), null);
  assert.equal(grantProblem("edit", "view", false, ctx), null);
  assert.deepEqual(grantProblem("edit", "manage", false, ctx), msg("share.level"));
});

test("grantProblem: viewers and downloaders cannot add collaborators by default", () => {
  assert.ok(grantProblem("view", "view", false, ctx));
  assert.ok(grantProblem("download", "view", false, ctx));
  assert.ok(grantProblem(null, "view", false, ctx));
});

test("grantProblem: when only managers may add, editors are refused", () => {
  const strict = { ...ctx, docDefaults: { ...DEFAULT_DOC_DEFAULTS, addCollaborators: "manage" as const } };
  assert.ok(grantProblem("edit", "view", false, strict));
  assert.equal(grantProblem("manage", "manage", false, strict), null);
});

test("grantProblem: changing an existing grant needs manage", () => {
  assert.ok(grantProblem("edit", "view", true, ctx));
  assert.equal(grantProblem("manage", "view", true, ctx), null);
});

test("grantableLevels lists levels up to the caller's own, highest first", () => {
  assert.deepEqual(grantableLevels("manage"), ["manage", "edit", "download", "view"]);
  assert.deepEqual(grantableLevels("edit"), ["edit", "download", "view"]);
});

test("inheritedAccess: inherit shows the department space, owner and admins", () => {
  const rows = inheritedAccess({ visibility: "inherit", department: "销售部", space: { ...DEFAULT_SPACE_SETTINGS, defaultMemberLevel: "download" }, owner: "林伟" });
  assert.deepEqual(rows, [
    { who: "owner", name: "林伟", level: "manage", from: null },
    { who: "admins", name: "", level: "manage", from: null },
    { who: "lead", name: "销售部", level: "manage", from: "销售部" },
    { who: "member", name: "销售部", level: "download", from: "销售部" },
  ]);
});

test("inheritedAccess: private drops the department, org adds everyone as view", () => {
  const priv = inheritedAccess({ visibility: "private", department: "销售部", space: DEFAULT_SPACE_SETTINGS, owner: "林伟" });
  assert.equal(priv.some((r) => r.from), false);
  const org = inheritedAccess({ visibility: "org", department: "销售部", space: DEFAULT_SPACE_SETTINGS, owner: "林伟" });
  assert.deepEqual(org.at(-1), { who: "org", name: "", level: "view", from: null });
  assert.equal(org.some((r) => r.from), false);
});

test("inheritedAccess: the space ceiling lowers a download default to view", () => {
  const rows = inheritedAccess({ visibility: "inherit", department: "销售部", space: { ...DEFAULT_SPACE_SETTINGS, defaultMemberLevel: "download", allowDownload: false }, owner: "林伟" });
  assert.equal(rows.at(-1)!.level, "view");
});

test("watermarkBackground: black SVG text, escaped", () => {
  const css = watermarkBackground('A<b>&"c', "2026-11-20");
  assert.match(css, /^url\("data:image\/svg\+xml,/);
  const svg = decodeURIComponent(css.slice('url("data:image/svg+xml,'.length, -2));
  assert.match(svg, /A&lt;b&gt;&amp;&quot;c · 2026-11-20/);
  // theme-lint:off — watermark SVG
  assert.match(svg, /fill='#000'/);
  // theme-lint:on
  assert.doesNotMatch(css, /<b>/);
});

test("protectHtml: view-only blocks selection, context menu and print; watermark tiles over the page", () => {
  const html = "<html><head><title>x</title></head><body><main></main></body></html>";
  const guarded = protectHtml(html, { viewOnly: true, watermark: null });
  assert.match(guarded, /user-select:none/);
  assert.match(guarded, /contextmenu/);
  assert.match(guarded, /@media print/);
  assert.doesNotMatch(guarded, /wd-watermark/);
  const marked = protectHtml(html, { viewOnly: false, watermark: { name: "林伟", date: "2026-11-20" } });
  assert.doesNotMatch(marked, /contextmenu/);
  assert.match(marked, /<body><svg class="wd-watermark"/);
  assert.match(marked, /林伟 · 2026-11-20/);
  assert.equal(protectHtml(html, { viewOnly: false, watermark: null }), html);
});

test("protectHtml: the watermark of a built deck is an element of its body", () => {
  const { html } = buildDeck("# 标题", { meta: { title: "t", lang: "zh-CN", theme: "vault" }, for: "readers", themeCss: () => "/* colours of <body> */" });
  const marked = protectHtml(html, { viewOnly: false, watermark: { name: "林伟", date: "2026-11-20" } });
  const body = marked.slice(marked.indexOf("</head>"));
  assert.match(body, /^<\/head>\s*<body[^>]*><svg class="wd-watermark"/);
  assert.equal(marked.split("wd-watermark\"").length, html.split("wd-watermark\"").length + 2, "written once: its class and its pattern");
});

test("publishProblem: managers create the link; editors may only republish to a live one", () => {
  assert.equal(publishProblem("manage", false, ctx), null);
  assert.equal(publishProblem("manage", true, ctx), null);
  assert.equal(publishProblem("edit", true, ctx), null);
  assert.deepEqual(publishProblem("edit", false, ctx), msg("publish.manage"));
  assert.ok(publishProblem("download", true, ctx));
  assert.ok(publishProblem("view", true, ctx));
  assert.ok(publishProblem(null, true, ctx));
});

test("publishProblem: a space or company that turns external sharing off blocks republishing too", () => {
  assert.ok(publishProblem("edit", true, { ...ctx, space: { ...DEFAULT_SPACE_SETTINGS, allowExternalShare: false } }));
  assert.ok(publishProblem("manage", true, { ...ctx, docDefaults: { ...DEFAULT_DOC_DEFAULTS, externalShare: false } }));
});

test("linkSettings: only 可管理 changes a link's password, expiry or email gate", () => {
  const settings = { password: "x", clearPassword: true, expiresAt: null, requireEmail: false };
  assert.deepEqual(linkSettings("manage", settings), settings);
  for (const level of ["edit", "download", "view", null] as const) assert.deepEqual(linkSettings(level, settings), {}, String(level));
});
