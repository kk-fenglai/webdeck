// What a click in the knowledge base or on the departments page may take away or let through, and whose click it is: the
// real pages and actions on a real database. What a person sends is read from the page they had open.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { departments, knowledgeFiles, members, orgs, productCards, users } from "./db/schema";
import type { Edits, FormSaved } from "./form-edits";
import { createWorkspace } from "./workspace";

let actions: typeof import("../app/(admin)/knowledge/actions");
let knowledge: typeof import("../app/(admin)/knowledge/page");
let departmentsPage: typeof import("../app/(admin)/settings/departments/page");
const PEOPLE = ["admin", "uploader", "colleague", "left", "outsider", "alone"];
before(async () => {
  await migrated();
  [actions, knowledge, departmentsPage] = await Promise.all([import("../app/(admin)/knowledge/actions"), import("../app/(admin)/knowledge/page"), import("../app/(admin)/settings/departments/page")]);
  await db.insert(users).values(PEOPLE.map((id) => ({ id, email: `${id}@example.com`, lang: "zh" as const })));
  await db.insert(orgs).values([{ id: "org", name: "示例公司", slug: "org" }, { id: "other", name: "别的公司", slug: "other" }]);
  await db.insert(members).values([
    { orgId: "org", userId: "admin", role: "admin" }, { orgId: "org", userId: "uploader", role: "rep" }, { orgId: "org", userId: "colleague", role: "rep" },
    { orgId: "other", userId: "outsider", role: "admin" }, { orgId: "other", userId: "left", role: "rep" },
  ]);
  await createWorkspace("alone", "", { kind: "personal", lang: "zh" });
});
beforeEach(async () => { await db.delete(productCards); await db.delete(knowledgeFiles); });

type Props = Record<string, unknown> & { children?: ReactNode };
type El = ReactElement<Props>;
function all(node: ReactNode, is: (e: El) => boolean): El[] {
  if (Array.isArray(node)) return node.flatMap((n) => all(n, is));
  if (!isValidElement<Props>(node)) return [];
  return [...(is(node) ? [node] : []), ...all(node.props.children, is)];
}
const router = { refresh() {} } as unknown as AppRouterInstance;
const html = (node: ReactNode) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router }, node));
const words = (node: ReactNode) => html(node).replace(/<script[^]*?<\/script>|<[^>]+>/g, "");

const open = async (who: string, tab: string) => (await actAs(who, () => knowledge.default({ searchParams: Promise.resolve({ tab }) }))).value!;
const hidden = (node: ReactNode) => Object.fromEntries(all(node, (e) => e.type === "input" && e.props.type === "hidden").map((e) => [String(e.props.name), String(e.props.value)]));
/** The button that starts with these words: what it says, what it asks first, and what a click on this very page sends. */
function button(page: ReactNode, says: string) {
  const f = all(page, (e) => e.type === "form").find((e) => words(e.props.children as ReactNode).startsWith(says));
  if (!f) return null;
  const asks = all(f, (e) => typeof e.props.confirm === "string")[0]?.props.confirm as string | undefined;
  return { text: words(f), asks, click: (who: string) => actAs(who, () => (f.props.action as (d: FormData) => Promise<void>)(form(hidden(f)))) };
}
/** The files and cards a page offers to delete. */
const offered = (page: ReactNode, action: "file" | "card") => action === "file"
  ? all(page, (e) => e.type === "form" && words(e.props.children as ReactNode) === "删除").map((e) => hidden(e).fileId)
  : [...html(page).matchAll(/<button[^>]*form="delete-([^"]+)"/g)].map((m) => m[1]);

const PRICE = { value: "1180" }, WHOLE = { priceRange: PRICE, moq: { value: "10" }, leadTime: { value: "40 天" } };
const addFile = async (uploadedBy: string | null, orgId = "org") => (await db.insert(knowledgeFiles).values({ orgId, name: "报价单.csv", kind: "csv", status: "ready", cardsExtracted: 1, uploadedBy }).returning())[0].id;
const addCard = async (row: Partial<typeof productCards.$inferInsert> = {}) => (await db.insert(productCards).values({ orgId: "org", model: "K-200", name: "封边机", ...row }).returning())[0].id;
const left = async () => [...await db.select({ id: knowledgeFiles.id }).from(knowledgeFiles), ...await db.select({ id: productCards.id }).from(productCards)].map((r) => r.id).sort();

/** Of each kind of thing, whose clicks delete it. */
const THINGS: Record<string, { make: () => Promise<{ file?: string; card?: string }>; by: string[] }> = {
  "a file": { make: async () => ({ file: await addFile("uploader") }), by: ["admin", "uploader"] },
  "a file of someone who left": { make: async () => ({ file: await addFile("left") }), by: ["admin"] },
  "an old file without an uploader": { make: async () => ({ file: await addFile(null) }), by: ["admin"] },
  "an extracted card": { make: async () => ({ card: await addCard({ fileId: await addFile("uploader") }) }), by: ["admin", "uploader"] },
  "an extracted card of someone who left": { make: async () => ({ card: await addCard({ fileId: await addFile("left") }) }), by: ["admin"] },
  "an extracted card of an old file": { make: async () => ({ card: await addCard({ fileId: await addFile(null) }) }), by: ["admin"] },
  "a card whose file is gone": { make: async () => ({ card: await addCard({ sources: [{ fileId: "gone", fileName: "报价单.csv" }] }) }), by: ["admin"] },
  "a card entered by hand": { make: async () => ({ card: await addCard({ approved: true, approvedBy: "uploader" }) }), by: ["admin"] },
};
for (const [thing, { make, by }] of Object.entries(THINGS)) test(`${thing}: ${by.join(" and ")} can delete it, and nobody else sees the button or gets it done by sending the request`, async () => {
  for (const who of ["admin", "uploader", "colleague", "left", "outsider"]) {
    await db.delete(productCards); await db.delete(knowledgeFiles);
    const { file, card } = await make(), id = (file ?? card)!, may = by.includes(who), inside = !["left", "outsider"].includes(who);
    if (inside) assert.deepEqual(offered(await open(who, file ? "files" : "cards"), file ? "file" : "card"), may ? [id] : [], `${who}: the button`);
    const before = await left();
    const press = (space: string) => actAs(who, () => (file ? actions.deleteFile(space, form({ fileId: id })) : actions.deleteCard(space, form({ cardId: id }))));
    const { to } = await press("org");
    assert.deepEqual(await left(), may ? before.filter((x) => x !== id) : before, `${who}: what is left`);
    if (inside) assert.deepEqual([to?.pathname, to?.searchParams.get("error")], ["/knowledge", may ? null : "forbidden"], who);
    else {
      assert.deepEqual([to?.pathname, to?.searchParams.get("error")], ["/home", "space.left"], who);
      await press("other");
      assert.deepEqual(await left(), before, `${who}, from their own space`);
    }
  }
});

test("a refused deletion is said on the knowledge base", async () => {
  const { to } = await actAs("colleague", async () => actions.deleteFile("org", form({ fileId: await addFile("uploader") })));
  const page = (await actAs("colleague", () => knowledge.default({ searchParams: Promise.resolve(Object.fromEntries(to!.searchParams)) }))).value;
  assert.match(words(page), /没有权限/);
});

test("deleting a file takes its cards along and no others", async () => {
  const file = await addFile("uploader");
  await addCard({ fileId: file });
  const other = await addCard();
  await actAs("uploader", () => actions.deleteFile("org", form({ fileId: file })));
  assert.deepEqual(await left(), [other]);
});

test("someone who stops being an admin while the request is under way deletes nothing", async () => {
  const file = await addFile("uploader"), card = await addCard();
  const transaction = db.transaction.bind(db) as (...args: unknown[]) => Promise<unknown>;
  const meanwhile = mock.method(db, "transaction", async (...args: unknown[]) => { await db.update(members).set({ role: "rep" }).where(eq(members.userId, "admin")); return transaction(...args); });
  try {
    await actAs("admin", () => actions.deleteFile("org", form({ fileId: file })));
    await db.update(members).set({ role: "admin" }).where(eq(members.userId, "admin"));
    await actAs("admin", () => actions.deleteCard("org", form({ cardId: card })));
  } finally {
    meanwhile.mock.restore();
    await db.update(members).set({ role: "admin" }).where(eq(members.userId, "admin"));
  }
  assert.deepEqual(await left(), [file, card].sort());
});

test("in a personal space its person deletes everything, also what has no uploader", async () => {
  const [{ orgId }] = await db.select().from(members).where(eq(members.userId, "alone"));
  const file = await addFile(null, orgId), card = await addCard({ orgId });
  assert.deepEqual([offered(await open("alone", "files"), "file"), offered(await open("alone", "cards"), "card")], [[file], [card]]);
  await actAs("alone", () => actions.deleteFile(orgId, form({ fileId: file })));
  await actAs("alone", () => actions.deleteCard(orgId, form({ cardId: card })));
  assert.deepEqual(await left(), []);
});

test("saving and deleting a card stand at opposite ends of their row", async () => {
  await addCard();
  const row = html(await open("admin", "cards")).match(/<div class="([^"]*)">(?:(?!<\/?div)[^])*保存(?:(?!<\/?div)[^])*删除卡片/);
  assert.match(row![1], /\bjustify-between\b/);
});

const approved = async () => (await db.select().from(productCards)).filter((c) => c.approved).map((c) => c.model).sort();

test("approving all says how many, and asks first only when some lack a price, an MOQ or a lead time, with their number", async () => {
  const file = await addFile("admin");
  await addCard({ ...WHOLE, fileId: file, model: "A" });
  await addCard({ ...WHOLE, fileId: file, model: "B" });
  for (const tab of ["files", "cards"]) {
    const all = button(await open("admin", tab), "全部标为已审核")!;
    assert.deepEqual([all.text, all.asks], ["全部标为已审核 (2)", undefined], tab);
  }
  for (const lacks of ["priceRange", "moq", "leadTime"]) await addCard({ ...WHOLE, [lacks]: null, model: lacks });
  await addCard({ ...WHOLE, approved: true, moq: null, model: "DONE" });
  const page = await open("admin", "cards");
  const some = button(page, "全部标为已审核")!;
  assert.equal(some.text, "全部标为已审核 (5)");
  assert.match(some.asks!, /3 张.*价格、起订量或交期/);
  await some.click("admin");
  assert.deepEqual(await approved(), ["A", "B", "DONE", "leadTime", "moq", "priceRange"]);
});

test("a card that came after the page was opened is not approved with the ones on it", async () => {
  const cost = { specs: { 成本: { value: "9" } } };
  for (const tab of ["files", "cards"]) for (const [says, more] of [["全部标为已审核", {}], ["通过含内部信息的", cost]] as const) {
    await db.delete(productCards); await db.delete(knowledgeFiles);
    const fileId = await addFile("admin");
    await addCard({ ...WHOLE, ...more, fileId, model: "SEEN" });
    const page = await open("admin", tab);
    await addCard({ ...WHOLE, ...more, fileId, model: "NEW" });
    await button(page, says)!.click("admin");
    assert.deepEqual(await approved(), ["SEEN"], `${tab}, ${says}`);
  }
});

test("a card that got internal details after the page was opened is not approved with the ordinary ones", async () => {
  const id = await addCard({ ...WHOLE, model: "SEEN" });
  await addCard({ ...WHOLE, model: "PLAIN" });
  const page = await open("admin", "cards");
  await db.update(productCards).set({ specs: { 成本: { value: "9" } } }).where(eq(productCards.id, id));
  await button(page, "全部标为已审核")!.click("admin");
  assert.deepEqual(await approved(), ["PLAIN"]);
});

test("a card someone else approved after the page was opened stays approved by them", async () => {
  const id = await addCard(WHOLE);
  const page = await open("admin", "cards");
  await db.update(productCards).set({ approved: true, approvedBy: "uploader" }).where(eq(productCards.id, id));
  await button(page, "全部标为已审核")!.click("admin");
  assert.equal((await db.select().from(productCards))[0].approvedBy, "uploader");
});

test("a request to approve all that names no cards approves none and says the page is old", async () => {
  await addCard(WHOLE);
  const { to } = await actAs("admin", () => actions.approveAll("org", form({})));
  assert.deepEqual([await approved(), to?.pathname, to?.searchParams.get("error")], [[], "/knowledge", "form.outdated"]);
});

test("a new department whose name is only spaces: the form says so and nothing is added; a name adds one", async () => {
  const page = (await actAs("admin", () => departmentsPage.default())).value;
  const add = all(page, (e) => typeof e.props.save === "function" && words(e).includes("添加部门"))[0];
  assert.ok(add, "the form answers in its place");
  const save = async (edits: Edits) => (await actAs("admin", () => (add.props.save as (e: Edits) => Promise<FormSaved>)(edits))).value!;
  const names = async () => (await db.select().from(departments)).map((d) => [d.name, d.cadence]);
  assert.deepEqual(await save({ name: { was: "", now: "   " }, cadence: { was: "weekly", now: "monthly" } }), { ok: false, error: { code: "content.invalid" } });
  assert.deepEqual(await names(), []);
  const done = await save({ name: { was: "", now: " 外贸部 " }, cadence: { was: "weekly", now: "monthly" } });
  assert.deepEqual([done.ok && done.fields, await names()], [add.props.fields, [["外贸部", "monthly"]]]);
});

test("a new department cannot be typed before the page answers, when the form would forget it", async () => {
  const sent = html((await actAs("admin", () => departmentsPage.default())).value);
  assert.match(sent, /<fieldset[^>]* disabled=""[^>]*>(?:(?!<\/fieldset>)[^])*placeholder="新部门名称"/);
});
