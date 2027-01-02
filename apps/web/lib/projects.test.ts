import test from "node:test";
import assert from "node:assert/strict";
import { makeT } from "./i18n/core";
import { parseProjectQuery, projectHref, projectSubtitle, projectKindLabel, selectProjects, type ProjectCard } from "./projects";

const at = (n: number) => new Date(2026, 10, 20 - n);
const card = (o: Partial<ProjectCard> & Pick<ProjectCard, "id">): ProjectCard => ({
  kind: "slides", title: o.id, theme: "vault", lang: "zh", updatedAt: at(0), ownerId: "me", ownerName: "Me", ownerLeft: false, why: { via: "owner" },
  departmentId: null, department: null, period: null, submitted: false, published: false, opens: 0, ...o,
});
const s1 = card({ id: "s1", updatedAt: at(0), published: true, opens: 5 });
const r1 = card({ id: "r1", updatedAt: at(1), departmentId: "sales", department: "销售部", period: "2026-Q3", submitted: true });
const s2 = card({ id: "s2", updatedAt: at(2), ownerId: "other", ownerName: "O" });
const r2 = card({ id: "r2", updatedAt: at(3), ownerId: "other", ownerName: "O", departmentId: "rd", department: "研发部", period: "2026-11" });
const g1 = card({ id: "g1", kind: "page", updatedAt: at(4), departmentId: "sales", department: "销售部" });
const all = [s1, r1, s2, r2, g1];
const ids = (cs: ProjectCard[]) => cs.map((c) => c.id);

test("mine lists only my projects, newest first", () => assert.deepEqual(ids(selectProjects(all, "mine", "me", {})), ["s1", "r1", "g1"]));
test("shared lists others' projects, newest first", () => assert.deepEqual(ids(selectProjects(all, "shared", "me", {})), ["s2", "r2"]));
test("kind filter", () => {
  assert.deepEqual(ids(selectProjects(all, "mine", "me", { kind: "slides" })), ["s1", "r1"]);
  assert.deepEqual(ids(selectProjects(all, "mine", "me", { kind: "page" })), ["g1"]);
});
test("department and period filters keep only work filed there", () => {
  assert.deepEqual(ids(selectProjects(all, "mine", "me", { departmentId: "sales" })), ["r1", "g1"]);
  assert.deepEqual(ids(selectProjects(all, "shared", "me", { period: "2026-11" })), ["r2"]);
});
test("subtitle: filed work shows department, period and submission; the rest shows its link", () => {
  const t = makeT("zh");
  assert.equal(projectSubtitle(s1, t), "已发布 · 打开 5 次");
  assert.equal(projectSubtitle(s2, t), "草稿");
  assert.equal(projectSubtitle(r1, t), "销售部 · 2026-Q3 · 已提交");
  assert.equal(projectSubtitle(r2, t), "研发部 · 2026-11 · 草稿");
});
test("subtitle in English", () => assert.equal(projectSubtitle(s1, makeT("en")), "Published · 5 opens"));
test("subtitle distinguishes unpublished changes and revoked links for both slides and free pages", () => {
  const zh = makeT("zh"), en = makeT("en");
  for (const kind of ["slides", "page"] as const) {
    const outdated = card({ id: `o-${kind}`, kind, published: true, outdated: true, opens: 2 } as ProjectCard);
    const revoked = card({ id: `v-${kind}`, kind, published: false, revoked: true, opens: 4 } as ProjectCard);
    assert.equal(projectSubtitle(outdated, zh), "有改动没发布 · 打开 2 次");
    assert.equal(projectSubtitle(outdated, en), "Unpublished changes · 2 opens");
    assert.equal(projectSubtitle(revoked, zh), "已撤回");
    assert.equal(projectSubtitle(revoked, en), "Revoked");
  }
});
test("subtitle for department-assigned projects reflects published, outdated and revoked link status instead of Draft", () => {
  const zh = makeT("zh"), en = makeT("en");
  for (const kind of ["slides", "page"] as const) {
    const pub = card({ id: `dp-${kind}`, kind, departmentId: "sales", department: "销售部", published: true, opens: 3 });
    const outdated = card({ id: `do-${kind}`, kind, departmentId: "sales", department: "销售部", published: true, outdated: true, opens: 3 });
    const revoked = card({ id: `dv-${kind}`, kind, departmentId: "sales", department: "销售部", published: false, revoked: true, opens: 3 });
    assert.equal(projectSubtitle(pub, zh), "销售部 · 已发布 · 打开 3 次");
    assert.equal(projectSubtitle(pub, en), "销售部 · Published · 3 opens");
    assert.equal(projectSubtitle(outdated, zh), "销售部 · 有改动没发布 · 打开 3 次");
    assert.equal(projectSubtitle(outdated, en), "销售部 · Unpublished changes · 3 opens");
    assert.equal(projectSubtitle(revoked, zh), "销售部 · 已撤回");
    assert.equal(projectSubtitle(revoked, en), "销售部 · Revoked");
  }
});
test("slides open in /slides, free pages in /pages", () => {
  assert.equal(projectHref(s1), "/slides/s1");
  assert.equal(projectHref(g1), "/pages/g1");
});
test("labels", () => {
  assert.equal(projectKindLabel(r1), "幻灯片");
  assert.equal(projectKindLabel(g1), "自由页面");
});
test("query parsing", () => {
  assert.deepEqual(parseProjectQuery({}), { mode: "new" });
  assert.deepEqual(parseProjectQuery({ view: "mine", type: "slides", department: "sales" }), { mode: "list", view: "mine", filter: { kind: "slides", departmentId: "sales" } });
  assert.deepEqual(parseProjectQuery({ view: "shared", type: "page" }), { mode: "list", view: "shared", filter: { kind: "page" } });
  assert.deepEqual(parseProjectQuery({ type: "slides", department: "sales" }), { mode: "redirect", to: "/home?view=mine&type=slides&department=sales" });
  assert.deepEqual(parseProjectQuery({ view: "recent" }), { mode: "redirect", to: "/home?view=mine" });
  assert.deepEqual(parseProjectQuery({ view: "bogus" }), { mode: "new" });
});
