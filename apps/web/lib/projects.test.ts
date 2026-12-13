import test from "node:test";
import assert from "node:assert/strict";
import { makeT } from "./i18n/core";
import { isSlides } from "./kinds";
import { parseProjectQuery, projectHref, projectSubtitle, projectKindLabel, selectProjects, type ProjectCard } from "./projects";

const at = (n: number) => new Date(2026, 10, 20 - n);
const card = (o: Partial<ProjectCard> & Pick<ProjectCard, "id">): ProjectCard => ({
  kind: "slides", title: o.id, theme: "vault", lang: "zh", updatedAt: at(0), ownerId: "me", ownerName: "Me",
  departmentId: null, department: null, period: null, submitted: false, published: false, opens: 0, ...o,
});
const s1 = card({ id: "s1", updatedAt: at(0), published: true, opens: 5 });
const r1 = card({ id: "r1", updatedAt: at(1), departmentId: "sales", department: "销售部", period: "2026-Q3", submitted: true });
const s2 = card({ id: "s2", updatedAt: at(2), ownerId: "other", ownerName: "O" });
const r2 = card({ id: "r2", updatedAt: at(3), ownerId: "other", ownerName: "O", departmentId: "rd", department: "研发部", period: "2026-11" });
const g1 = card({ id: "g1", kind: "page", updatedAt: at(4), departmentId: "sales", department: "销售部" });
const all = [s1, r1, s2, r2, g1];
const ids = (cs: ProjectCard[]) => cs.map((c) => c.id);

test("recent lists everything, newest first", () => assert.deepEqual(ids(selectProjects(all, "recent", "me", {})), ["s1", "r1", "s2", "r2", "g1"]));
test("mine lists only my projects", () => assert.deepEqual(ids(selectProjects(all, "mine", "me", {})), ["s1", "r1", "g1"]));
test("shared lists others' projects", () => assert.deepEqual(ids(selectProjects(all, "shared", "me", {})), ["s2", "r2"]));
test("kind filter", () => {
  assert.deepEqual(ids(selectProjects(all, "recent", "me", { kind: "slides" })), ["s1", "r1", "s2", "r2"]);
  assert.deepEqual(ids(selectProjects(all, "recent", "me", { kind: "page" })), ["g1"]);
});
test("department and period filters keep only work filed there", () => {
  assert.deepEqual(ids(selectProjects(all, "recent", "me", { departmentId: "sales" })), ["r1", "g1"]);
  assert.deepEqual(ids(selectProjects(all, "recent", "me", { period: "2026-11" })), ["r2"]);
});
test("subtitle: filed work shows department, period and submission; the rest shows its link", () => {
  const t = makeT("zh");
  assert.equal(projectSubtitle(s1, t), "已发布 · 打开 5 次");
  assert.equal(projectSubtitle(s2, t), "草稿");
  assert.equal(projectSubtitle(r1, t), "销售部 · 2026-Q3 · 已提交");
  assert.equal(projectSubtitle(r2, t), "研发部 · 2026-11 · 草稿");
});
test("subtitle in English", () => assert.equal(projectSubtitle(s1, makeT("en")), "Published · 5 opens"));
test("slides open in /slides, free pages in /pages", () => {
  assert.equal(projectHref(s1), "/slides/s1");
  assert.equal(projectHref(g1), "/pages/g1");
});
test("labels", () => {
  assert.equal(projectKindLabel(r1), "幻灯片");
  assert.equal(projectKindLabel(g1), "自由页面");
});
test("query parsing maps the old report and proposal types to slides", () => {
  assert.deepEqual(parseProjectQuery({ type: "report", department: "sales" }), { view: "recent", filter: { kind: "slides", departmentId: "sales" } }); // kind-audit:ok
  assert.deepEqual(parseProjectQuery({ type: "proposal" }).filter, { kind: "slides" }); // kind-audit:ok
  assert.deepEqual(parseProjectQuery({ type: "page" }).filter, { kind: "page" });
  assert.deepEqual(parseProjectQuery({ view: "bogus" }).view, "recent");
});
test("stored kinds from before the merge read as slides", () => {
  for (const k of ["slides", "report", "proposal"]) assert.equal(isSlides(k), true, k); // kind-audit:ok
  assert.equal(isSlides("page"), false);
});
