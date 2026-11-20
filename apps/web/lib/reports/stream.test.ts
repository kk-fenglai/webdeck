import test from "node:test";
import assert from "node:assert/strict";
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
