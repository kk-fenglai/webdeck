import test from "node:test";
import assert from "node:assert/strict";
import { ERRORS } from "../i18n/errors";
import { ReportStreamParser, type ReportEvent } from "./stream";

const DATA = JSON.stringify({
  values: [{ key: "a", label: "A", value: 1, source: null }],
  charts: [{ key: "c", type: "bar", categories: ["x"], series: [{ name: "s", valueKeys: ["a"] }] }],
});
const FULL = `前言会被忽略\n<data>${DATA}</data>\n<slide>\n# 一\n{{v:a}}\n</slide>\n<slide>\n## 二\n</slide>\n<reply>已生成两页</reply>\n`;

const run = (chunks: string[]) => {
  const p = new ReportStreamParser();
  const out: ReportEvent[] = [];
  for (const c of chunks) out.push(...p.push(c));
  out.push(...p.end());
  return out;
};

test("emits data, slides in order, then reply", () => {
  const ev = run([FULL]);
  assert.deepEqual(ev.map((e) => e.type), ["data", "slide", "slide", "reply"]);
  const d = ev[0] as Extract<ReportEvent, { type: "data" }>;
  assert.equal(d.values[0].key, "a");
  assert.equal(d.values[0].edited, null);
  assert.equal(d.charts[0].key, "c");
  assert.deepEqual(ev.slice(1, 3).map((e) => (e as { index: number }).index), [0, 1]);
  assert.equal((ev[1] as { markdown: string }).markdown, "# 一\n{{v:a}}");
  assert.equal((ev[3] as { text: string }).text, "已生成两页");
});

test("tags split across chunk boundaries are handled", () => {
  const chunks = FULL.match(/[\s\S]{1,3}/g)!;
  assert.deepEqual(run(chunks), run([FULL]));
});

test("a slide is emitted only when its closing tag arrives", () => {
  const p = new ReportStreamParser();
  assert.deepEqual(p.push("<slide>\n# 一\n正文"), []);
  assert.deepEqual(p.push("</slid"), []);
  const ev = p.push("e>");
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, "slide");
});

test("invalid JSON in <data> emits an error event and no data", () => {
  const ev = run(["<data>{not json</data><slide>x</slide>"]);
  assert.equal(ev.filter((e) => e.type === "data").length, 0);
  assert.equal(ev[0].type, "error");
});

test("end() on a truncated stream emits error and does not emit the partial slide", () => {
  const ev = run(["<slide>完整</slide><slide>半页没有结尾"]);
  assert.deepEqual(ev.map((e) => e.type), ["slide", "error"]);
  assert.equal((ev[0] as { markdown: string }).markdown, "完整");
});

test("text outside tags is ignored", () => {
  const ev = run(["好的，下面是内容 <slide>A</slide> 中间的话 <reply>r</reply> 结束"]);
  assert.deepEqual(ev.map((e) => e.type), ["slide", "reply"]);
});

test("<data> entries are checked field by field; bad ones are dropped and listed", () => {
  const good = { key: "ok", label: "好", value: 3, unit: "家", display: "99家", source: { kind: "cell", fileId: "f", sheet: "S", cell: "B2" } };
  const values = [
    good,
    { key: "bad key", label: "x", value: 1, source: null },
    { key: "inf", label: "x", value: null, source: null },
    { key: "obj", label: "x", value: { a: 1 }, source: null },
    { key: "kind", label: "x", value: 1, source: { kind: "guess" } },
    { key: "op", label: "x", value: 1, source: { kind: "derived", op: "pow", of: ["ok"] } },
    { key: "of", label: "x", value: 1, source: { kind: "derived", op: "sum", of: "ok" } },
    { key: "page", label: "x", value: 1, source: { kind: "quote", fileId: "f", page: "2", quote: "q" } },
    { key: "cell", label: "x", value: 1, source: { kind: "cell", fileId: "f", sheet: "S", cell: 2 } },
    { key: "q", label: "x", value: 1, source: { kind: "quote", fileId: "f", page: 2, quote: "有 1 个" } },
    { key: "d", label: "x", value: 1, source: { kind: "derived", op: "pct_change", of: ["ok", "q"] } },
    "not an object",
  ];
  const charts = [
    { key: "c", type: "bar", categories: ["a"], series: [{ name: "s", valueKeys: ["ok"] }] },
    { key: "pie", type: "pie", categories: ["a"], series: [] },
    { key: "cats", type: "line", categories: "a", series: [] },
    { key: "series", type: "table", categories: ["a"], series: [{ name: 1, valueKeys: ["ok"] }] },
    { key: "vk", type: "bar", categories: ["a"], series: [{ name: "s", valueKeys: [1] }] },
  ];
  const ev = run([`<data>${JSON.stringify({ values, charts })}</data>`]);
  assert.equal(ev.length, 1);
  const d = ev[0] as Extract<ReportEvent, { type: "data" }>;
  assert.deepEqual(d.values.map((v) => v.key), ["ok", "q", "d"]);
  assert.equal(d.values[0].display, undefined);
  assert.deepEqual(d.charts.map((c) => c.key), ["c"]);
  assert.deepEqual(d.rejected.map((r) => r.key), ["bad key", "inf", "obj", "kind", "op", "of", "page", "cell", "?", "pie", "cats", "series", "vk"]);
  assert.ok(d.rejected.every((r) => ERRORS[r.reason.code]));
});

test("a <data> block may leave out the list it has nothing for", () => {
  const p = new ReportStreamParser();
  const events = [...p.push('<data>{"values":[{"key":"a","label":"A","value":1,"source":null}]}</data><slide>\n# T\n</slide>'), ...p.end()];
  const data = events.find((e) => e.type === "data");
  assert.ok(data && data.type === "data" && data.values.length === 1 && data.charts.length === 0);
  assert.ok(!events.some((e) => e.type === "error"));
  const q = new ReportStreamParser();
  assert.ok(q.push('<data>{"values":"x"}</data>').some((e) => e.type === "error"));
});

test("a card source keeps only the card id and field, and needs both", () => {
  const values = [
    { key: "a", label: "a", value: 5, source: { kind: "card", cardId: "c1", field: "moq", card: "x", file: "y.pdf", page: 2 } },
    { key: "b", label: "b", value: 5, source: { kind: "card", cardId: "c1" } },
  ];
  const [ev] = new ReportStreamParser().push(`<data>${JSON.stringify({ values, charts: [] })}</data>`);
  assert.ok(ev.type === "data");
  assert.deepEqual(ev.values.map((v) => v.source), [{ kind: "card", cardId: "c1", field: "moq" }]);
  assert.deepEqual(ev.rejected.map((r) => r.key), ["b"]);
});

test("the language comes out on its own, and never in a slide or the reply", () => {
  const texts = (ev: ReportEvent[]) => JSON.stringify(ev.filter((e) => e.type !== "lang"));
  const langs = (ev: ReportEvent[]) => ev.flatMap((e) => (e.type === "lang" ? [e.code] : []));
  for (const text of [
    `<lang>en</lang>\n${FULL}`,
    FULL.replace("<slide>\n# 一", "<slide>\n<lang>en</lang>\n# 一"),
    FULL.replace("<slide>\n# 一", "<slide>\n<lang>en\n# 一"),
    FULL.replace("已生成两页", "已生成两页\n<lang>en</lang>"),
  ]) for (const chunks of [[text], text.match(/[\s\S]{1,3}/g)!]) {
    assert.deepEqual(langs(run(chunks)), ["en"], text);
    assert.equal(texts(run(chunks)), texts(run([FULL])), text);
  }
});

test("a <lang> that is never closed loses nothing after it", () => {
  for (const slip of ["<lang>en\n", "<lang>\n", "<lang>en<lang>", `<lang>${"en ".repeat(30)}`]) for (const n of [3, 10_000]) {
    const ev = run((slip + FULL).match(new RegExp(`[\\s\\S]{1,${n}}`, "g"))!);
    assert.deepEqual(ev, run([FULL]), slip);
  }
  assert.deepEqual(run(["<lang>en"]), []);
});

test("no part is open while the language arrives", () => {
  const p = new ReportStreamParser();
  p.push("<lang>e");
  assert.equal(p.open, null);
});

test("the reply's language comes out on its own, apart from the page's, and never in a slide or the reply", () => {
  const marked = (mark: string) => FULL.replace("<reply>", `${mark}<reply>`);
  for (const [text, code] of [
    [marked("<reply-lang>zh-CN</reply-lang>\n"), "zh-CN"],
    [FULL.replace("<reply>", "<reply><reply-lang>zh-CN</reply-lang>\n"), "zh-CN"],
    [marked("<reply-lang></reply-lang>"), ""],
    [marked("<reply-lang>zh-CN\n"), null],
  ] as const) for (const n of [1, 7, 10_000]) {
    const chunks = `<lang>en</lang>${text}`.match(new RegExp(`[\\s\\S]{1,${n}}`, "g"))!;
    const ev = run(chunks);
    assert.deepEqual(ev.flatMap((e) => (e.type === "replyLang" ? [e.code] : [])), code === null ? [] : [code], text);
    assert.deepEqual(ev.filter((e) => e.type !== "replyLang"), run([`<lang>en</lang>${FULL}`]), text);
  }
});

test("empty {{}} in AI slide output is stripped at the source outside code blocks", () => {
  const raw = `<slide>\n## 配置\n\n- [[待补充：{{}}工位与设备的对应关系]]\n- 普通 {{ }} 文字\n- 行内 \`{{}}\`\n\n\`\`\`\n{{}}\n\`\`\`\n</slide>\n<reply>ok</reply>`;
  const slide = run([raw]).find((e) => e.type === "slide") as { type: "slide"; markdown: string };
  assert.ok(slide);
  assert.ok(slide.markdown.includes("[[待补充：工位与设备的对应关系]]"), slide.markdown);
  assert.ok(!slide.markdown.replace(/```[\s\S]*?```|`[^`]*`/g, "").includes("{{}}"), slide.markdown);
  assert.ok(slide.markdown.includes("`{{}}`"), slide.markdown);
  assert.ok(slide.markdown.includes("```\n{{}}\n```"), slide.markdown);
});
