import test from "node:test";
import assert from "node:assert/strict";
import { makeT } from "./i18n/core";
import { spaceKind } from "./kinds";
import { parseProjectQuery, projectHref, projectSubtitle, projectKindLabel, selectProjects, type ProjectCard } from "./projects";

const base = { theme: "vault", lang: "zh" };
const at = (n: number) => new Date(2026, 10, 20 - n);
const p1: ProjectCard = { ...base, id: "p1", kind: "proposal", title: "P1", updatedAt: at(0), ownerId: "me", ownerName: "Me", status: { kind: "proposal", published: true, opens: 5 } };
const r1: ProjectCard = { ...base, id: "r1", kind: "report", title: "R1", updatedAt: at(1), ownerId: "me", ownerName: "Me", status: { kind: "report", departmentId: "sales", department: "销售部", period: "2026-Q3", submitted: true } };
const p2: ProjectCard = { ...base, id: "p2", kind: "proposal", title: "P2", updatedAt: at(2), ownerId: "other", ownerName: "O", status: { kind: "proposal", published: false, opens: 0 } };
const r2: ProjectCard = { ...base, id: "r2", kind: "report", title: "R2", updatedAt: at(3), ownerId: "other", ownerName: "O", status: { kind: "report", departmentId: "rd", department: "研发部", period: "2026-11", submitted: false } };
const all = [p1, r1, p2, r2];
const ids = (cs: ProjectCard[]) => cs.map((c) => c.id);

test("recent lists everything, newest first", () => assert.deepEqual(ids(selectProjects(all, "recent", "me", {})), ["p1", "r1", "p2", "r2"]));
test("mine lists only my projects", () => assert.deepEqual(ids(selectProjects(all, "mine", "me", {})), ["p1", "r1"]));
test("shared lists others' projects", () => assert.deepEqual(ids(selectProjects(all, "shared", "me", {})), ["p2", "r2"]));
test("kind filter", () => assert.deepEqual(ids(selectProjects(all, "recent", "me", { kind: "report" })), ["r1", "r2"]));
test("department and period filters apply to reports only", () => {
  assert.deepEqual(ids(selectProjects(all, "recent", "me", { departmentId: "sales" })), ["r1"]);
  assert.deepEqual(ids(selectProjects(all, "recent", "me", { period: "2026-11" })), ["r2"]);
});
test("subtitle", () => {
  const t = makeT("zh");
  assert.equal(projectSubtitle(p1, t), "已发布 · 打开 5 次");
  assert.equal(projectSubtitle(p2, t), "草稿");
  assert.equal(projectSubtitle(r1, t), "销售部 · 2026-Q3 · 已提交");
  assert.equal(projectSubtitle(r2, t), "研发部 · 2026-11 · 草稿");
});
test("subtitle in English", () => assert.equal(projectSubtitle(p1, makeT("en")), "Published · 5 opens"));
test("href", () => { assert.equal(projectHref(p1), "/decks/p1"); assert.equal(projectHref(r1), "/reports/r1"); });
test("query parsing keeps old /reports?department= links working", () => {
  assert.deepEqual(parseProjectQuery({ type: "report", department: "sales" }), { view: "recent", filter: { kind: "report", departmentId: "sales" } });
  assert.deepEqual(parseProjectQuery({ view: "bogus" }).view, "recent");
});

test("a deck written with the AI is a web page until it is filed under a department", () => {
  assert.equal(projectKindLabel(r1), "汇报@kind");
  assert.equal(projectKindLabel({ ...r1, status: { ...r1.status, departmentId: null, department: null } } as ProjectCard), "网页@kind");
  assert.equal(projectKindLabel(all.find((c) => c.kind === "proposal")!), "方案@kind");
});

const g1: ProjectCard = { ...base, id: "g1", kind: "page", title: "G1", updatedAt: at(4), ownerId: "me", ownerName: "Me", status: { kind: "report", departmentId: "sales", department: "销售部", period: null, submitted: false } };

test("a page links to /pages/<id> and is called a free page", () => {
  assert.equal(projectHref({ id: "x", kind: "page" }), "/pages/x");
  assert.equal(projectKindLabel(g1), "自由页面");
});
test("kind filter keeps only pages", () => assert.deepEqual(ids(selectProjects([...all, g1], "recent", "me", { kind: "page" })), ["g1"]));
test("query parsing accepts type=page", () => assert.deepEqual(parseProjectQuery({ type: "page" }).filter, { kind: "page" }));
test("spaceKind is true for the kinds resolveLevel governs", () => {
  assert.equal(spaceKind("report"), true);
  assert.equal(spaceKind("page"), true);
  assert.equal(spaceKind("proposal"), false);
});
