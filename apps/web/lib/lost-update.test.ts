// Two people open the same thing, the first saves, then the second saves without having seen it. The second must not
// silently replace what the first wrote. Every action and route that can write is registered here: a new one fails this
// test until someone says how it treats the case.
// The database in this process has one connection, so two saves in the same instant cannot be tried here; that the
// check and the write are one statement is what covers it.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { desc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "./db";
import { deckPermissions, decks, deckValues, deckVersions, departments, glossary, members, orgs, productCards, publications, spaceSettings, users } from "./db/schema";
import { verifyPassword } from "./crypto";
import type { Edits, Fields, FormSaved } from "./form-edits";
import { readMessage, sentence, type Message } from "./i18n/errors";

const PAGES = ["# 第一页甲", "## 第二页乙\n\n交期 {{v:days}}", "## 第三页丙"];
const MARKDOWN = `${PAGES.join("\n\n---\n\n")}\n`;
const FIRST = MARKDOWN.replace("第一页甲", "第一页甲（甲改的）");
const THIRD = MARKDOWN.replace("第三页丙", "第三页丙（乙改的）");
const mark = (markdown: string) => createHash("sha256").update(markdown, "utf8").digest("hex");

let slides: typeof import("../app/(admin)/slides/actions");
let knowledge: typeof import("../app/(admin)/knowledge/actions");
let chat: typeof import("../app/api/slides/[id]/chat/route");
let store: typeof import("./slides/store");
let connector: typeof import("./connector/pages");
let pages: typeof import("../app/(admin)/pages/actions");
let settings: typeof import("../app/(admin)/settings/actions");
let depts: typeof import("../app/(admin)/settings/departments/actions");
let fields: typeof import("./form-fields");
let publishMark: typeof import("./slides/draft").publishMark;
let account: typeof import("../app/(admin)/settings/account/actions");
let org: typeof orgs.$inferSelect;
before(async () => {
  await migrated();
  [slides, knowledge, chat, store, connector] = await Promise.all([import("../app/(admin)/slides/actions"), import("../app/(admin)/knowledge/actions"), import("../app/api/slides/[id]/chat/route"), import("./slides/store"), import("./connector/pages")]);
  await db.insert(users).values([{ id: "a", email: "a@example.com", name: "甲" }, { id: "b", email: "b@example.com", name: "乙" }]);
  [pages, settings, depts, account] = await Promise.all([import("../app/(admin)/pages/actions"), import("../app/(admin)/settings/actions"), import("../app/(admin)/settings/departments/actions"), import("../app/(admin)/settings/account/actions")]);
  fields = await import("./form-fields");
  ({ publishMark } = await import("./slides/draft"));
  [org] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
  await db.insert(members).values([{ orgId: "org", userId: "a", role: "admin" }, { orgId: "org", userId: "b", role: "admin" }]);
});

const VALUE = { key: "days", label: "交期", value: 30, unit: "天", source: null, edited: null };
async function deck() {
  const [row] = await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: MARKDOWN }).returning();
  await db.insert(deckValues).values({ deckId: row.id, key: "days", data: VALUE });
  return row;
}
const read = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
const versions = (id: string) => db.select().from(deckVersions).where(eq(deckVersions.deckId, id)).orderBy(desc(deckVersions.version));

/** Runs an action as `who`: true when it says it saved, or what it told the person. */
async function saves(who: string, run: () => Promise<{ ok: true } | { ok: false; error: Message }>): Promise<true | Message> {
  const { value } = await actAs(who, run);
  return value!.ok ? true : value!.error;
}
const saveText = (who: string, id: string, markdown: string, base = mark(MARKDOWN)) => saves(who, () => slides.saveReportText(id, markdown, base));
const turn = async (row: typeof decks.$inferSelect, slideIndex: number | null, written: string[]) => store.saveTurn({
  deck: row, org, userId: "a", instruction: "改一下", slideIndex, slides: written, values: [], charts: [], reply: "已改好", lang: null, noticeLang: "zh", rejected: [], userText: "",
});
const send = (who: string, id: string, body: object) => actAs(who, async () => {
  const res = await chat.POST(new NextRequest(`http://localhost:3000/api/slides/${id}/chat`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  return { status: res.status, text: await res.text() };
});

type Editors = {
  first: () => Promise<true | Message>; second: () => Promise<true | Message>;
  /** Everything of theirs that is kept where people see it, and the words each of them wrote. */
  now: () => Promise<string>; words: [string, string];
};
const done = (who: string, run: () => Promise<unknown>) => async () => { await actAs(who, run); return true as const; };
async function card(more: Partial<typeof productCards.$inferInsert>) {
  const [{ id }] = await db.insert(productCards).values({ orgId: "org", model: "VB-500", name: "保温杯", ...more }).returning();
  return { id, now: async () => JSON.stringify((await db.select().from(productCards).where(eq(productCards.id, id)))[0]) };
}
async function page() {
  const [row] = await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "page", title: "网页", lang: "zh-CN", markdown: "" }).returning();
  const [version] = await db.insert(deckVersions).values({ deckId: row.id, version: 1, markdown: "", html: "<!DOCTYPE html><html lang=zh-CN><title>网页</title><p>正文</p></html>", slides: 1, slideTitles: ["网页"], createdBy: "a" }).returning();
  await db.update(decks).set({ currentVersionId: version.id }).where(eq(decks.id, row.id));
  return row;
}
/** Both have opened it when a case returns. */
const CASES: Record<string, () => Promise<Editors>> = {
  async "text typed in the studio"() {
    const { id } = await deck();
    return { first: () => saveText("a", id, FIRST), second: () => saveText("b", id, THIRD), now: async () => (await read(id)).markdown, words: ["（甲改的）", "（乙改的）"] };
  },
  async "one number"() {
    const { id } = await deck();
    const to = (who: string, value: number) => saves(who, () => slides.updateValue(id, "days", value, 30));
    return { first: () => to("a", 45), second: () => to("b", 60), now: async () => JSON.stringify((await db.select().from(deckValues).where(eq(deckValues.deckId, id)))[0].data), words: ['"value":45', '"value":60'] };
  },
  async "going back to an earlier version"() {
    const row = await deck();
    await turn(row, 2, ["## 第三页丙（乙要的旧版）"]);
    await turn(await read(row.id), 2, [PAGES[2]]);
    return { first: () => saveText("a", row.id, FIRST), second: () => saves("b", () => slides.restoreSlidesVersion(row.id, 1, mark(MARKDOWN))), now: async () => (await read(row.id)).markdown, words: ["（甲改的）", "（乙要的旧版）"] };
  },
  async "a slide the AI changes, chosen on a page that has moved on"() {
    const { id } = await deck();
    const second = async () => {
      const { value } = await send("b", id, { message: "写得更短", slideIndex: 0, mark: mark(MARKDOWN) });
      return value!.status === 200 ? true : readMessage((JSON.parse(value!.text) as { error: unknown }).error);
    };
    return { first: () => saveText("a", id, `${PAGES[1]}（甲改的）\n\n---\n\n${PAGES[2]}\n`), second, now: async () => (await read(id)).markdown, words: ["（甲改的）", "revised"] };
  },
  async "Claude's connector"() {
    const row = await deck();
    const m = { user: { id: "a", email: "a@example.com", name: "甲" }, org, member: (await db.select().from(members).where(eq(members.userId, "a")))[0] };
    const second = () => connector.updatePage(m as never, { id: row.id, revision: row.updatedAt.toISOString(), slide: { number: 3, markdown: "## 第三页丙（乙改的）" } })
      .then(() => true as const, () => ({ code: "page.stale" }) as Message);
    return { first: () => saveText("a", row.id, FIRST), second, now: async () => (await read(row.id)).markdown, words: ["（甲改的）", "（乙改的）"] };
  },
  async "a product card approved meanwhile"() {
    const { id, now } = await card({});
    const opened = JSON.parse(await now());
    return {
      first: done("a", () => knowledge.setApproved("org", form({ cardId: id, approved: "1" }))),
      second: () => saves("b", () => knowledge.updateCard("org", id, { name: { was: opened.name, now: "保温杯（新）" } })), now, words: ['"approved":true', "（新）"],
    };
  },
  async "a glossary term added twice"() {
    const add = (who: string, en: string) => () => saves(who, () => knowledge.addTerm("org", "保温杯", { t_en: en }));
    return { first: add("a", "vacuum flask"), second: add("b", "thermos"), now: async () => JSON.stringify(await db.select().from(glossary)), words: ["vacuum flask", "thermos"] };
  },
  async "one's own name, open in two windows"() {
    const save = (now: string) => () => saves("a", () => account.updateProfile("org", { name: { was: "甲", now } }));
    return { first: save("林薇"), second: save("李想"), now: async () => JSON.stringify(await db.select({ name: users.name }).from(users)), words: ["林薇", "李想"] };
  },
};

/** A form as someone opened it: `one` and `other` are two of its fields, each with two values nobody has yet. */
type OpenForm = { save: (edits: Edits) => Promise<FormSaved>; read: () => Promise<Fields>; one: [string, string, string]; other: [string, string, string] };
/** The time zone a publish dialog shows its days in: here the one the server falls back to. */
const SHOWN_IN = "UTC";
const only = async <T,>(rows: Promise<T[]>) => (await rows)[0];
const FORMS: Record<string, () => Promise<OpenForm>> = {
  async "product card"() {
    const { id } = await card({ leadTime: { value: "20 天" }, moq: { value: "500" } });
    return { save: (e) => knowledge.updateCard("org", id, e), read: async () => fields.cardFields(await only(db.select().from(productCards).where(eq(productCards.id, id)))), one: ["leadTime", "35 天", "15 天"], other: ["moq", "900", "800"] };
  },
  async "a card's specs"() {
    const { id } = await card({ specs: { 容量: { value: "500 ml" }, 颜色: { value: "黑" } } });
    return { save: (e) => knowledge.updateCard("org", id, e), read: async () => fields.cardFields(await only(db.select().from(productCards).where(eq(productCards.id, id)))), one: ["spec:容量", "750 ml", "350 ml"], other: ["spec:重量", "300 g", "310 g"] };
  },
  async "slide info"() {
    const { id } = await deck();
    return { save: (e) => slides.updateReportInfo(id, e), read: async () => fields.slidesInfoFields(await read(id)), one: ["title", "新名字", "别的名字"], other: ["customerName", "Müller", "Schmidt"] };
  },
  async "page info"() {
    const [a, b] = await db.insert(departments).values([{ orgId: "org", name: "外贸部" }, { orgId: "org", name: "内贸部" }]).returning();
    const { id } = await page();
    return { save: (e) => pages.updatePageInfo(id, e), read: async () => fields.pageInfoFields(await read(id)), one: ["title", "新名字", "别的名字"], other: ["departmentId", a.id, b.id] };
  },
  async "publish settings"() {
    const { id } = await deck();
    const mark = async () => publishMark((await read(id)).markdown, await store.loadDeckData(id));
    return linkForm(id, async (e) => slides.publishSlides(id, await mark(), SHOWN_IN, e));
  },
  async "publish settings of a free page"() {
    const { id } = await page();
    return linkForm(id, (e) => pages.publishPage(id, SHOWN_IN, e));
  },
  async "company and brand"() {
    return { save: (e) => settings.updateBrand("org", e), read: async () => fields.brandFields(await only(db.select().from(orgs))), one: ["companyName", "Kaiyue Ltd", "Kaiyue GmbH"], other: ["repeatNotifyMinutes", "30", "0"] };
  },
  async "company defaults"() {
    return { save: (e) => settings.saveDocDefaults("org", e), read: async () => fields.docDefaultFields(await only(db.select().from(orgs))), one: ["watermark", "on", ""], other: ["download", "edit", "download"] };
  },
  async "department"() {
    const [{ id }] = await db.insert(departments).values({ orgId: "org", name: "销售部" }).returning();
    return { save: (e) => depts.saveDepartment("org", id, e), read: async () => fields.departmentFields(await only(db.select().from(departments).where(eq(departments.id, id)))), one: ["name", "海外销售部", "国内销售部"], other: ["cadence", "monthly", "quarterly"] };
  },
  async "department security"() {
    const [{ id }] = await db.insert(departments).values({ orgId: "org", name: "研发部" }).returning();
    return { save: (e) => depts.saveSpaceSettings("org", id, e), read: async () => fields.spaceFields(await only(db.select().from(spaceSettings).where(eq(spaceSettings.departmentId, id)))), one: ["defaultMemberLevel", "edit", "download"], other: ["allowDownload", "", "on"] };
  },
};
async function linkForm(id: string, save: OpenForm["save"]): Promise<OpenForm> {
  await actAs("a", () => save({}));
  return { save, read: async () => fields.linkFields(await only(db.select().from(publications).where(eq(publications.deckId, id))), SHOWN_IN), one: ["expiresAt", "2030-05-06", "2031-07-08"], other: ["requireEmail", "on", ""] };
}
const answer = async (who: string, run: () => Promise<FormSaved>) => (await actAs(who, run)).value!;

for (const [name, open] of Object.entries(FORMS)) {
  test(`${name}: two people change different fields, and both changes are there`, async () => {
    const { save, read, one, other } = await open();
    const seen = await read();
    assert.ok((await answer("a", () => save({ [one[0]]: { was: seen[one[0]] ?? "", now: one[1] } }))).ok);
    const saved = await answer("b", () => save({ [other[0]]: { was: seen[other[0]] ?? "", now: other[1] } }));
    const expected = { ...seen, [one[0]]: one[1], [other[0]]: other[1] };
    assert.deepEqual(await read(), expected);
    assert.ok(saved.ok);
    assert.deepEqual(saved.fields, expected, "the form is told what is saved now");
  });

  test(`${name}: both changed the same field, so nothing of the second is written until they choose`, async () => {
    const { save, read, one, other } = await open();
    const seen = await read();
    const [field, first, mine] = one;
    // a field with two values has none left that is new to both; these start from the third
    const was = [first, mine].includes(seen[field]) ? "(before)" : seen[field] ?? "";
    if (was === "(before)") await answer("a", () => save({ [field]: { was: seen[field], now: first } }));
    else assert.ok((await answer("a", () => save({ [field]: { was, now: first } }))).ok);
    const before = await read();
    const free = other.slice(1).find((v) => v !== before[other[0]])!;
    const both = { [field]: { was, now: mine }, [other[0]]: { was: before[other[0]] ?? "", now: free } };
    const told = await answer("b", () => save(both));
    assert.ok(!told.ok);
    assert.deepEqual(told.theirs, { [field]: first });
    for (const lang of ["zh", "en"] as const) assert.notEqual(sentence(lang, told.error), sentence(lang, readMessage(null)));
    assert.deepEqual(await read(), before, "not even the field nobody else touched");
    assert.ok((await answer("b", () => save({ ...both, [field]: { was: first, now: mine } }))).ok);
    assert.deepEqual(await read(), { ...before, [field]: mine, [other[0]]: free });
    // the answer was lost, so it is sent again
    assert.ok((await answer("b", () => save({ ...both, [field]: { was: first, now: mine } }))).ok);
  });

  test(`${name}: what does not say what its fields said is refused and changes nothing`, async () => {
    const { save, read, one } = await open();
    const before = await read();
    for (const sent of [{ [one[0]]: one[1] }, form({ [one[0]]: one[1] }), "x", null]) {
      const { value, to } = await actAs("b", () => save(sent as never));
      const told = value && !value.ok ? value.error : readMessage(to?.searchParams.get("error"));
      assert.equal(told.code, "form.outdated");
    }
    assert.deepEqual(await read(), before);
  });
}

test("forms of a page opened before this check say so where that page shows it", async () => {
  const { id } = await deck();
  const sent = form({ id, cardId: "x", term: "x", name: "x" });
  for (const [run, path] of [
    [() => knowledge.updateCard("org", sent as never, undefined as never), "/knowledge"], [() => knowledge.addTerm("org", sent as never, undefined as never), "/knowledge"],
    [() => settings.updateBrand("org", sent as never), "/settings"], [() => account.updateProfile("org", sent as never), "/settings/account"],
    [() => slides.publishSlides(sent as never, undefined as never, undefined as never, undefined as never), `/slides/${id}`], [() => pages.publishPage(sent as never, undefined as never, undefined as never), `/pages/${id}`],
  ] as const) {
    const { to } = await actAs("a", run as () => Promise<unknown>);
    assert.equal(to?.pathname, path);
    assert.equal(to.searchParams.get("error"), "form.outdated");
  }
});

test("a term that is there already: its translations come back first, and choosing mine replaces only what I filled in", async () => {
  const add = async (filled: Fields, seen?: Fields) => (await actAs("a", () => knowledge.addTerm("org", "板材", filled, seen))).value!;
  const entry = async () => fields.termFields(await only(db.select().from(glossary).where(eq(glossary.term, "板材"))));
  assert.ok((await add({ t_en: "panel", t_de: "Platte", note: "E1" })).ok);
  const told = await add({ t_en: "board", t_fr: "panneau", note: "" });
  assert.ok(!told.ok && told.error.code === "term.exists");
  assert.deepEqual(told.known, { t_en: "panel", t_de: "Platte", note: "E1" });
  assert.equal((await entry()).t_en, "panel");
  // it changed once more while they were deciding
  await db.update(glossary).set({ translations: { en: "sheet", de: "Platte" } }).where(eq(glossary.term, "板材"));
  const again = await add({ t_en: "board", t_fr: "panneau" }, told.known);
  assert.ok(!again.ok && again.known?.t_en === "sheet");
  assert.ok((await add({ t_en: "board", t_fr: "panneau" }, again.known)).ok);
  assert.deepEqual(await entry(), { t_en: "board", t_de: "Platte", t_fr: "panneau", note: "E1" });
});

test("a link's password: another one set meanwhile is not replaced unseen, and leaving it empty keeps it", async () => {
  const { id } = await page();
  const link = () => only(db.select().from(publications).where(eq(publications.deckId, id)));
  const publish = (who: string, edits: Edits) => answer(who, () => pages.publishPage(id, SHOWN_IN, edits));
  const set = await publish("a", { password: { was: "", now: "first-one" } });
  assert.ok(set.ok && !JSON.stringify(set).includes("first-one"));
  const told = await publish("b", { password: { was: "", now: "second-one" } });
  assert.ok(!told.ok && told.theirs?.password);
  assert.ok((await publish("b", { requireEmail: { was: "", now: "on" } })).ok);
  assert.ok(await verifyPassword("first-one", (await link()).passwordHash!));
  assert.ok((await publish("b", { password: { was: told.theirs!.password, now: "second-one" } })).ok);
  assert.ok((await publish("b", { password: { was: told.theirs!.password, now: "second-one" } })).ok, "sent again after a lost answer");
  assert.ok(await verifyPassword("second-one", (await link()).passwordHash!));
  const [now] = [fields.linkFields(await link(), SHOWN_IN).password];
  assert.ok((await publish("a", { password: { was: now, now: "" } })).ok);
  assert.equal((await link()).passwordHash, null);
});

test("who may only edit publishes without touching the link's settings, and cannot move a project", async () => {
  await db.insert(users).values({ id: "c", email: "c@example.com", name: "丙" }).onConflictDoNothing();
  await db.insert(members).values({ orgId: "org", userId: "c", role: "rep" }).onConflictDoNothing();
  const [{ id: departmentId }] = await db.insert(departments).values({ orgId: "org", name: "设计部" }).returning();
  const { id } = await page();
  await answer("a", () => pages.publishPage(id, SHOWN_IN, { expiresAt: { was: "", now: "2030-05-06" } }));
  await db.insert(deckPermissions).values({ deckId: id, principalKind: "user", principalId: "c", level: "edit" });
  assert.ok((await answer("c", () => pages.publishPage(id, SHOWN_IN, { expiresAt: { was: "2030-05-06", now: "" } }))).ok);
  assert.equal(fields.linkFields(await only(db.select().from(publications).where(eq(publications.deckId, id))), SHOWN_IN).expiresAt, "2030-05-06");
  const moved = await answer("c", () => pages.updatePageInfo(id, { departmentId: { was: "", now: departmentId } }));
  assert.ok(!moved.ok && moved.error.code === "forbidden");
  assert.ok((await answer("c", () => pages.updatePageInfo(id, { title: { was: "网页", now: "丙改的" } }))).ok);
});

for (const [name, open] of Object.entries(CASES)) test(`${name}: whoever saves second does not silently replace what the first saved`, async () => {
  const { first, second, now, words } = await open();
  assert.equal(await first(), true);
  assert.ok((await now()).includes(words[0]), "the first save is there");
  const told = await second();
  const kept = await now();
  assert.ok(kept.includes(words[0]), `the first one's words are gone: ${kept}`);
  if (told === true) assert.ok(kept.includes(words[1]), "the second was told it was saved");
  else for (const lang of ["zh", "en"] as const) assert.notEqual(sentence(lang, told), sentence(lang, readMessage(null)), "the second is told why");
});

test("saving a product card keeps every spec, also past the 20th", async () => {
  const names = Array.from({ length: 25 }, (_, i) => `参数${i + 1}`);
  const { id } = await card({ specs: Object.fromEntries(names.map((n) => [n, { value: "1" }])) });
  const specs = async () => (await only(db.select().from(productCards).where(eq(productCards.id, id)))).specs;
  assert.ok((await answer("a", () => knowledge.updateCard("org", id, { moq: { was: "", now: "900" } }))).ok);
  assert.equal(Object.keys(await specs()).length, 25);
  assert.ok((await answer("a", () => knowledge.updateCard("org", id, { "spec:参数24": { was: "1", now: "2" }, "spec:参数25": { was: "1", now: "" } }))).ok);
  assert.equal((await specs()).参数24.value, "2");
  assert.equal(Object.keys(await specs()).length, 24);
});

test("one person typing fast does not collide with themselves", async () => {
  const { id } = await deck();
  let base = mark(MARKDOWN);
  for (const typed of ["第一", "第一页", "第一页改"]) {
    const { value } = await actAs("a", () => slides.saveReportText(id, MARKDOWN.replace("第一页甲", typed), base));
    assert.ok(value!.ok);
    base = value!.value.mark;
  }
  assert.ok((await read(id)).markdown.includes("第一页改"));
});

test("a new name, theme or publication is no reason to refuse the text typed next", async () => {
  const { id } = await deck();
  await actAs("b", () => slides.updateReportInfo(id, { title: { was: "报价", now: "新名字" } }));
  await actAs("b", () => slides.setReportTheme(id, "signal"));
  await actAs("b", async () => slides.publishSlides(id, publishMark((await read(id)).markdown, await store.loadDeckData(id)), SHOWN_IN, {}));
  assert.equal((await db.select().from(publications).where(eq(publications.deckId, id))).length, 1);
  assert.equal(await saveText("a", id, FIRST), true);
  assert.equal((await read(id)).title, "新名字");
});

test("a save whose answer got lost can be sent again", async () => {
  const { id } = await deck();
  assert.equal(await saveText("a", id, FIRST), true);
  assert.equal(await saveText("a", id, FIRST), true);
});

test("a page opened before this check existed sends no mark: it is refused and changes nothing", async () => {
  const { id } = await deck();
  assert.notEqual(await saves("a", () => slides.saveReportText(id, FIRST, undefined as never)), true);
  assert.equal((await read(id)).markdown, MARKDOWN);
});

test("while the AI writes, no save is accepted that it would replace", async () => {
  const { id } = await deck();
  const writing = send("a", id, { message: "全部重写", slideIndex: null });
  while (!(await read(id)).lockedBy) await new Promise((r) => setTimeout(r, 5));
  const told = await saveText("b", id, THIRD);
  await writing;
  assert.notEqual(told, true);
  const { markdown } = await read(id);
  assert.ok(markdown.includes("第三季度经营汇报"), markdown);
  // the same words, saved over what the AI wrote without having seen it
  assert.notEqual(await saveText("b", id, THIRD), true);
  assert.equal((await read(id)).markdown, markdown);
});

// The lock can run out before a turn does, so what it wrote may meet a draft that moved on.
test("the AI's slide goes in beside what was changed on another slide meanwhile, also when its slide has moved", async () => {
  const row = await deck();
  await db.update(decks).set({ markdown: FIRST }).where(eq(decks.id, row.id));
  await turn(row, 2, ["## 第三页（AI 写的）"]);
  let { markdown } = await read(row.id);
  assert.ok(markdown.includes("（甲改的）") && markdown.includes("（AI 写的）") && !markdown.includes("第三页丙"), markdown);

  const moved = await deck();
  await db.update(decks).set({ markdown: `${PAGES[1]}\n\n---\n\n${PAGES[2]}\n` }).where(eq(decks.id, moved.id));
  await turn(moved, 2, ["## 第三页（AI 写的）"]);
  ({ markdown } = await read(moved.id));
  assert.equal(markdown, `${PAGES[1]}\n\n---\n\n## 第三页（AI 写的）\n`);
});

for (const [what, slideIndex] of [["the whole deck", null], ["the same slide", 0]] as const) test(`the AI wrote ${what} while it was changed: the draft stays, and what the AI wrote is a version to go back to`, async () => {
  const row = await deck();
  await db.update(decks).set({ markdown: FIRST }).where(eq(decks.id, row.id));
  const saved = await turn(row, slideIndex, ["# 第一页（AI 写的）"]);
  assert.equal((await read(row.id)).markdown, FIRST);
  assert.equal(saved.markdown, FIRST);
  const [kept] = await versions(row.id);
  assert.ok(kept.markdown.includes("（AI 写的）"));
  assert.ok(saved.notices.some((n) => n.includes(`第 ${kept.version} 版`)), String(saved.notices));
  const { value } = await actAs("a", () => slides.restoreSlidesVersion(row.id, kept.version, mark(FIRST)));
  assert.ok(value!.ok);
  assert.ok((await read(row.id)).markdown.includes("（AI 写的）"));
});

test("choosing my words over someone else's keeps theirs as a version, and theirs over mine keeps mine", async () => {
  const { id } = await deck();
  await saveText("a", id, FIRST);
  assert.equal(await saves("b", () => slides.saveReportText(id, THIRD, mark(FIRST), { keepReplaced: true })), true);
  assert.equal((await read(id)).markdown, THIRD);
  assert.equal((await versions(id))[0].markdown, FIRST);
  assert.equal(await saves("b", () => slides.keepReportText(id, FIRST.replace("第二页乙", "第二页（没存上的）"))), true);
  assert.equal((await read(id)).markdown, THIRD);
  assert.ok((await versions(id))[0].markdown.includes("（没存上的）"));
});

test("publishing slides or numbers that changed since the dialog showed them asks to look first", async () => {
  const { id } = await deck();
  const seen = async () => publishMark((await read(id)).markdown, await store.loadDeckData(id));
  const publish = (shown: string) => answer("a", () => slides.publishSlides(id, shown, SHOWN_IN, {}));
  const refused = async (shown: string) => { const r = await publish(shown); return !r.ok && r.error.code; };
  const before = await seen();
  await saveText("b", id, FIRST);
  assert.equal(await refused(before), "slides.changed");
  const text = await seen();
  await actAs("b", () => slides.updateValue(id, "days", 45, 30));
  assert.equal(await refused(text), "slides.changed");
  assert.equal((await db.select().from(publications).where(eq(publications.deckId, id))).length, 0);
  const done = await publish(await seen());
  assert.ok(done.ok && done.to?.endsWith("published=1"));
});

type How = { case: string } | { form: string } | { safe: string };
const own = "makes something new", removes = "removes one thing", one = "sets one value the person just picked, so the last choice counts";
/** How each way to write treats someone who has not seen the last change. */
const WRITERS: Record<string, Record<string, How>> = {
  "app/(admin)/slides/actions.ts": {
    startReport: { safe: own }, createReport: { safe: own }, reportOptions: { safe: "reads" }, earlierVersions: { safe: "reads" }, loadShare: { safe: "reads" }, searchCollaborators: { safe: "reads" },
    saveReportText: { case: "text typed in the studio" }, keepReportText: { safe: "adds a version, the draft stays" }, updateValue: { case: "one number" }, restoreSlidesVersion: { case: "going back to an earlier version" },
    updateReportInfo: { form: "slide info" },
    publishSlides: { form: "publish settings" },
    setReportTheme: { safe: one }, submitReport: { safe: one }, setVisibility: { safe: one }, grant: { safe: one }, revoke: { safe: removes }, revokeSlidesLink: { safe: one }, deleteReport: { safe: removes },
    translateSlides: { safe: "machine translation of the saved slides; nobody edits it by hand" }, translateAllStaleSlides: { safe: "as translateSlides" }, removeSlidesTranslation: { safe: removes }, republishSlidesLanguages: { safe: "copies what is saved to the link" },
  },
  "app/(admin)/pages/actions.ts": {
    startPage: { safe: own }, importPage: { safe: own }, revokePageLink: { safe: one }, deletePage: { safe: removes },
    restorePageVersion: { safe: "a free page changes only by new versions, so what was replaced is in the list" },
    publishPage: { form: "publish settings of a free page" },
    updatePageInfo: { form: "page info" },
  },
  "app/(admin)/knowledge/actions.ts": {
    importUrl: { safe: own }, createCard: { safe: own }, deleteFile: { safe: removes }, deleteCard: { safe: removes }, removeTerm: { safe: removes },
    reextract: { safe: "says before it starts that edited cards are lost" }, addColumnBack: { safe: "says before it starts that edited cards are lost" }, setApproved: { safe: one }, approveAll: { safe: one },
    updateCard: { form: "product card" },
    addTerm: { case: "a glossary term added twice" },
  },
  "app/(admin)/settings/actions.ts": {
    invite: { safe: own }, resendInvite: { safe: "makes a new link each time, and the last one counts; an invitation accepted or withdrawn meanwhile is left alone, and the person is told (invites.test.ts)" }, withdrawInvite: { safe: removes }, addChannel: { safe: own }, testChannel: { safe: "saves nothing" }, removeMember: { safe: removes }, removeChannel: { safe: removes }, setRole: { safe: one }, toggleEmail: { safe: one },
    updateBrand: { form: "company and brand" },
    saveDocDefaults: { form: "company defaults" },
  },
  "app/(admin)/settings/departments/actions.ts": {
    addDepartment: { safe: own }, archiveDepartment: { safe: one }, setDepartmentMember: { safe: one },
    saveDepartment: { form: "department" },
    saveSpaceSettings: { form: "department security" },
  },
  "app/(admin)/settings/account/actions.ts": {
    setLanguage: { safe: one }, rememberLanguage: { safe: one }, setPassword: { safe: "asks for the password it replaces" }, sendPasswordLink: { safe: "adds a link of its own" }, requestEmailChange: { safe: one }, cancelEmailChange: { safe: removes },
    bindProvider: { safe: own }, unbindProvider: { safe: removes },
    updateProfile: { case: "one's own name, open in two windows" },
  },
  "app/(admin)/settings/token-actions.ts": { createApiToken: { safe: own }, revokeApiToken: { safe: removes }, disconnectApp: { safe: removes } },
  "app/(admin)/settings/balance/actions.ts": { setMonthlyAlert: { safe: one }, addMoney: { safe: "opens a payment page and changes no balance" } },
  "app/(admin)/space-actions.ts": { switchSpace: { safe: one } },
  "app/(auth)/login/actions.ts": { sendLink: { safe: "signs in" }, passwordLogin: { safe: "signs in" }, continueWith: { safe: "leads to Google or Microsoft" }, register: { safe: own }, sendReset: { safe: "adds a link of its own" }, setNewPassword: { safe: "sets the password only while the link counts, and uses it up" } },
  "app/onboarding/actions.ts": { createCompany: { safe: own }, skipCompany: { safe: own }, joinTeam: { safe: own }, changeAccount: { safe: "signs out" }, haveAccount: { safe: "signs out, and takes away only an account nobody has used, under its lock (unused-account.test.ts)" } },
  "app/api/auth/[...nextauth]/route.ts": { POST: { safe: "signs in and out" } },
  "app/connect/actions.ts": { allow: { safe: own }, switchAccount: { safe: "signs out" }, switchAccountForFiles: { safe: "signs out" } },
  "app/api/connect/files/route.ts": { POST: { safe: own } },
  "app/api/connect/token/route.ts": { POST: { safe: "uses up a code or a token of one connection, and of two at once only one gets the next pair (connect/connections.test.ts)" } },
  "app/api/connect/revoke/route.ts": { POST: { safe: removes } },
  "app/api/slides/[id]/chat/route.ts": { POST: { case: "a slide the AI changes, chosen on a page that has moved on" } },
  "app/api/slides/[id]/files/route.ts": { POST: { safe: own }, PATCH: { safe: one }, DELETE: { safe: "takes one file off the project, and nothing changes when what becomes of it is not what the person was told (removed-file.test.ts); the slides, their numbers and the replies stay as they are" } },
  "app/api/pages/[id]/chat/route.ts": { POST: { safe: "createPageVersion refuses a base that is not current (save-errors.test.ts)" } },
  "app/api/pages/[id]/lock/route.ts": { DELETE: { safe: "clears only the caller's own active lock atomically, serialized against in-flight saves (pages/stop-turn.test.ts)" } },
  "app/api/mcp/route.ts": { POST: { case: "Claude's connector" }, DELETE: { safe: "saves nothing" } },
  "app/api/mcp/files/route.ts": { POST: { safe: own } },
  "app/api/knowledge/route.ts": { POST: { safe: own } },
  "app/api/uploads/route.ts": { POST: { safe: own }, PUT: { safe: own } },
  "app/api/account/confirm-email/route.ts": { POST: { safe: "changes the address only while the change the link was sent for is still the one waiting" } },
  "app/api/account/first-link/route.ts": { POST: { safe: "sets the password only while the link and the account wait for it, and uses the link up" } },
  "app/p/[slug]/route.ts": { POST: { safe: "opens the link's gate for one reader" } },
  "app/p/[slug]/answers/route.ts": { POST: { safe: own } },
  "app/p/[slug]/visit/route.ts": { POST: { safe: "counts a visit" } },
  "app/api/t/route.ts": { POST: { safe: "counts a visit" } },
  "app/api/stripe/webhook/route.ts": { POST: { safe: "adds entries to the ledger under the lock of the balance, each payment once" } },
  "app/api/site-admin/logout/route.ts": { POST: { safe: "clears the caller's own site-admin 2FA cookie" } },
  "app/api/site-admin/otp/send/route.ts": { POST: { safe: "replaces the caller's own pending site-admin OTP hash under send rate limits" } },
  "app/api/site-admin/otp/verify/route.ts": { POST: { safe: "consumes the caller's own pending site-admin OTP once and issues a 2FA cookie" } },
  "app/api/site-admin/users/[id]/suspend/route.ts": { POST: { safe: "locks the target user row FOR UPDATE in one transaction, refuses already_suspended with 409, and atomically writes site_admin_logs" } },
  "app/api/site-admin/users/[id]/restore/route.ts": { POST: { safe: "locks the target user row FOR UPDATE in one transaction, refuses already_active with 409, and atomically writes site_admin_logs" } },
};
/** Actions written inside a page: how many, all of which only call the ones above. */
const INLINE: Record<string, number> = { "app/(admin)/settings/departments/page.tsx": 4, "app/(admin)/layout.tsx": 1 };

test("every action and route that can write is registered here", () => {
  const web = fileURLToPath(new URL("../", import.meta.url));
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "app", "lib", "components"], { cwd: web, encoding: "utf8" }).split("\n").filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts"));
  const found: Record<string, string[]> = {}, inline: Record<string, number> = {};
  for (const f of files) {
    const src = readFileSync(web + f, "utf8");
    const names = /^\s*"use server"/.test(src) ? [...src.matchAll(/^export (?:async function|const) (\w+)/gm)].map((m) => m[1])
      : /\/route\.ts$/.test(f) ? [...src.matchAll(/^export (?:async function|const) (POST|PUT|PATCH|DELETE)\b/gm)].map((m) => m[1]) : [];
    if (names.length) found[f] = names.sort();
    const within = /^\s*"use server"/.test(src) ? 0 : src.split('"use server"').length - 1;
    if (within) inline[f] = within;
  }
  assert.deepEqual(found, Object.fromEntries(Object.entries(WRITERS).map(([f, names]) => [f, Object.keys(names).sort()])));
  assert.deepEqual(inline, INLINE);
  for (const how of Object.values(WRITERS).flatMap((names) => Object.values(names))) {
    if ("case" in how) assert.ok(how.case in CASES, how.case);
    if ("form" in how) assert.ok(how.form in FORMS, how.form);
  }
});
