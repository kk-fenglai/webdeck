// What the home page says about a project of somebody else: whose it is and why one can see it. The real page runs on a
// real database; also its titles and what it says when a list is empty.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import { markup } from "./test-markup";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { deckPermissions, decks, departmentMembers, departments, members, orgs, users } from "./db/schema";
import type { Lang } from "./i18n/core";

type Grant = [kind: "user" | "department" | "role", id: string];
let page: typeof import("../app/(admin)/home/page");
before(async () => { await migrated(); page = await import("../app/(admin)/home/page"); });

/** Li Hua owns the projects. Me is a sales rep in Sales and in Design, and the boss an admin in no department. */
beforeEach(async () => {
  await db.execute(sql`truncate users, orgs cascade`);
  await db.insert(users).values([{ id: "li", name: "李华" }, { id: "me", name: "王芳" }, { id: "boss", name: "老板" }, { id: "nameless", name: " " }].map((u) => ({ ...u, email: `${u.id}@example.com` })));
  await db.insert(orgs).values({ id: "o", slug: "o", name: "示例公司" });
  await db.insert(members).values(["li", "me", "boss", "nameless"].map((userId) => ({ orgId: "o", userId, role: userId === "boss" ? "admin" as const : "rep" as const })));
  await db.insert(departments).values([["sales", "销售部", 2], ["design", "设计部", 1], ["law", "法务部", 0]].map(([id, name, sortOrder]) => ({ id: String(id), orgId: "o", name: String(name), sortOrder: Number(sortOrder) })));
  await db.insert(departmentMembers).values(["sales", "design"].map((departmentId) => ({ departmentId, userId: "me" })));
});

const project = async (over: Partial<typeof decks.$inferInsert> = {}, ...grants: Grant[]) => {
  const [{ id }] = await db.insert(decks).values({ orgId: "o", ownerId: "li", title: "Trail500", visibility: "private", ...over }).returning();
  if (grants.length) await db.insert(deckPermissions).values(grants.map(([principalKind, principalId]) => ({ deckId: id, principalKind, principalId, level: "view" as const })));
};
const find = (node: ReactNode, name: string): ReactElement<Record<string, unknown>> | undefined => {
  for (const n of Children.toArray(node)) if (isValidElement<Record<string, unknown>>(n)) {
    const found = typeof n.type === "function" && n.type.name === name ? n : find(n.props.children as ReactNode, name);
    if (found) return found;
  }
};
const findTag = (node: ReactNode, tag: string): ReactElement<Record<string, unknown>> | undefined => {
  for (const n of Children.toArray(node)) if (isValidElement<Record<string, unknown>>(n)) {
    const found = n.type === tag ? n : findTag(n.props.children as ReactNode, tag);
    if (found) return found;
  }
};
const DAY = /(\d+月\d+日|\d+\/\d+|\d+ \w{3}).*$/;
/** The page as `who` has it: its two titles, the list as HTML, and the lines of each card under its title, without the date. */
async function home(who: string, query: Record<string, string> = { view: "shared" }, lang: Lang = "zh") {
  const { value } = await actAs(who, async () => {
    const props = { searchParams: Promise.resolve(query) };
    const tree = await page.default(props);
    const hero = find(tree, "HomeHero");
    const h1 = hero ? undefined : findTag(tree, "h1");
    const grid = find(tree, "ProjectGrid");
    const title = hero ? hero.props.title : h1?.props.children;
    return { tab: (await (page.generateMetadata as (p: typeof props) => Promise<{ title: string }>)(props)).title, title, html: grid ? await markup(grid) : "" };
  }, { cookies: { lang } });
  const { html } = value!;
  const cards = [...html.matchAll(/<a\b.*?<\/a>/g)].map(([a]) => [...a.matchAll(/<div\b[^>]*class="[^"]*text-\[1\dpx\][^"]*"[^>]*>(.*?)<\/div>/g)].slice(1).map((d) => d[1].replace(/<[^>]+>/g, "").replace(DAY, "").replace(/ · $/, "")));
  return { ...value!, cards, words: html.replace(/<[^>]+>/g, "") };
}
const line = async (who = "me", lang: Lang = "zh") => (await home(who, { view: "shared" }, lang)).cards[0]?.[1];

for (const [what, over, grants, zh, en] of [
  ["I was added", {}, [["user", "me"]], "李华 · 分享给你", "李华 · Shared with you"],
  ["my department was added", {}, [["department", "design"]], "李华 · 设计部", "李华 · 设计部"],
  ["it is filed in my department", { departmentId: "sales", visibility: "inherit" }, [], "李华 · 销售部", "李华 · 销售部"],
  ["my role was added", {}, [["role", "rep"]], "李华 · 业务员都能看", "李华 · All sales reps can see it"],
  ["the company can see it", { visibility: "org" }, [], "李华 · 全公司可看", "李华 · Everyone in the company can see it"],
  ["added myself, through a department, a role and the company", { departmentId: "sales", visibility: "org" }, [["role", "rep"], ["department", "sales"], ["user", "me"]], "李华 · 分享给你", "李华 · Shared with you"],
  ["through a department, a role and the company", { visibility: "org" }, [["role", "rep"], ["department", "sales"]], "李华 · 销售部", "李华 · 销售部"],
  ["through a role and the company", { visibility: "org" }, [["role", "rep"]], "李华 · 业务员都能看", "李华 · All sales reps can see it"],
  ["another department that was added, not the one it is filed in", { departmentId: "law", visibility: "inherit" }, [["department", "design"]], "李华 · 设计部", "李华 · 设计部"],
  ["two departments: the one it is filed in", { departmentId: "sales", visibility: "inherit" }, [["department", "design"]], "李华 · 销售部", "李华 · 销售部"],
  ["two departments that were added: the one the company lists first", {}, [["department", "sales"], ["department", "design"]], "李华 · 设计部", "李华 · 设计部"],
] as [string, Partial<typeof decks.$inferInsert>, Grant[], string, string][]) test(`why I see it: ${what}`, async () => {
  await project(over, ...grants);
  assert.deepEqual([await line(), await line("me", "en")], [zh, en]);
  assert.equal((await home("me", { view: "shared" })).cards[0][1], zh);
});

test("an admin reads that they see it as an admin only when nothing else lets them", async () => {
  await project();
  assert.deepEqual([await line("boss"), await line("boss", "en")], ["李华 · 你是管理员，所以能看到", "李华 · You can see it as an admin"]);
  assert.equal(await line("me"), undefined, "nobody else has it");
  for (const [over, grants, said] of [
    [{}, [["user", "boss"]], "分享给你"], [{ visibility: "org" }, [], "全公司可看"], [{}, [["role", "admin"]], "管理员都能看"], [{ departmentId: "law", visibility: "inherit" }, [], "法务部"],
  ] as [Partial<typeof decks.$inferInsert>, Grant[], string][]) {
    await db.delete(decks);
    await db.insert(departmentMembers).values({ departmentId: "law", userId: "boss" }).onConflictDoNothing();
    await project(over, ...grants);
    assert.equal(await line("boss"), `李华 · ${said}`);
  }
});

test("my own project says neither, however others see it, and leaves no empty line", async () => {
  await project({ ownerId: "me", departmentId: "sales", visibility: "org" }, ["user", "me"]);
  await project({ ownerId: "boss" });
  for (const [who, view] of [["me", "mine"], ["boss", "mine"]]) assert.equal((await home(who, { view })).cards[0].length, 1);
});

test("an owner without a name goes by the address colleagues see in the team list; one who left does not", async () => {
  await project({ ownerId: "nameless", visibility: "org" });
  assert.equal(await line(), "nameless@example.com · 全公司可看");
  await db.execute(sql`delete from members where user_id in ('nameless', 'li')`);
  assert.deepEqual([await line(), await line("me", "en")], ["已离开的同事 · 全公司可看", "A former colleague · Everyone in the company can see it"]);
  assert.doesNotMatch((await home("me")).html, /@/);
  await db.delete(decks);
  await project({ visibility: "org" });
  assert.deepEqual([await line(), await line("me", "en")], ["李华（已离开） · 全公司可看", "李华 (left) · Everyone in the company can see it"]);
  await db.execute(sql`update users set email = null where id = 'boss'`);
  await db.execute(sql`update users set name = null where id = 'boss'`);
  await db.delete(decks);
  await project({ ownerId: "boss", visibility: "org" });
  assert.deepEqual([await line(), await line("me", "en")], ["没填名字的同事 · 全公司可看", "An unnamed colleague · Everyone in the company can see it"]);
});

test("a card names a department once", async () => {
  await project({ departmentId: "sales", visibility: "inherit", period: "2026-Q3" });
  assert.deepEqual((await home("me")).cards, [["幻灯片 · 2026-Q3 · 草稿", "李华 · 销售部"]]);
  await db.delete(decks);
  await project({ departmentId: "sales", period: "2026-Q3" }, ["user", "me"]);
  assert.deepEqual((await home("me")).cards, [["幻灯片 · 销售部 · 2026-Q3 · 草稿", "李华 · 分享给你"]]);
});

test("each page has its own title on the page and in the browser's tab", async () => {
  for (const [lang, view, tab, title] of [
    ["zh", "", "新建", "今天要做什么？"], ["zh", "mine", "我的项目", "我的项目"], ["zh", "shared", "分享给我的", "分享给我的"],
    ["en", "", "New", "What are we making today?"], ["en", "mine", "My projects", "My projects"], ["en", "shared", "Shared with me", "Shared with me"],
  ] as const) {
    const shown = await home("me", view ? { view } : {}, lang);
    assert.deepEqual([shown.tab, shown.title], [tab, title], `${lang} ${view}`);
  }
});

test("an empty list says so in its own words, and a filter that leaves nothing says that", async () => {
  const none = { zh: "没有符合条件的项目。", en: "No projects match these filters." };
  for (const [lang, view, words] of [
    ["zh", "mine", "还没有项目。"], ["zh", "shared", "还没有人分享项目给你。"],
    ["en", "mine", "No projects yet."], ["en", "shared", "No one has shared a project with you yet."],
  ] as const) {
    assert.equal((await home("me", { view }, lang)).words, words);
    for (const filter of [{ type: "page" }, { department: "sales" }, { period: "2026-Q3" }] as Record<string, string>[]) assert.equal((await home("me", { view, ...filter }, lang)).words, none[lang]);
  }
});
