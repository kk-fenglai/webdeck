// What someone typed is only in the draft: no version is made of it. Whatever puts something else in the draft's place
// must keep it first, or it is gone for good.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { asc, eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import type { DeckChart, DeckValue } from "@webdeck/deck";
import { db } from "./db";
import { deckCharts, deckMessages, decks, deckValues, deckVersions, members, orgs, users } from "./db/schema";
import { createPageVersion } from "./publish";
import { markOf } from "./slides/draft";

const PAGES = ["# 第一页甲", "## 第二页乙\n\n交期 {{v:days}}\n\n{{chart:trend}}", "## 第三页丙"];
const MARKDOWN = `${PAGES.join("\n\n---\n\n")}\n`;
const TYPED = MARKDOWN.replace("第一页甲", "第一页甲（手写的 “引号”、  两个空格、emoji 🚲）");
const DAYS: DeckValue = { key: "days", label: "交期", value: 30, unit: "天", source: null, edited: null };
const TREND: DeckChart = { key: "trend", type: "bar", title: "走势", categories: ["1 月", "2 月"], series: [{ name: "交期", valueKeys: ["days", "days"] }] };

let slides: typeof import("../app/(admin)/slides/actions");
let chat: typeof import("../app/api/slides/[id]/chat/route");
let store: typeof import("./slides/store");
let pages: typeof import("../app/(admin)/pages/actions");
let connector: typeof import("./connector/pages");
let org: typeof orgs.$inferSelect;
before(async () => {
  await migrated();
  [pages, slides, chat, store, connector] = await Promise.all([import("../app/(admin)/pages/actions"), import("../app/(admin)/slides/actions"), import("../app/api/slides/[id]/chat/route"), import("./slides/store"), import("./connector/pages")]);
  await db.insert(users).values([{ id: "a", email: "a@example.com", name: "甲" }, { id: "b", email: "b@example.com", name: "乙" }]);
  [org] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
  await db.insert(members).values([{ orgId: "org", userId: "a", role: "admin" }, { orgId: "org", userId: "b", role: "admin" }]);
});

type Deck = typeof decks.$inferSelect;
const read = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
/** All there is of a draft: its text, numbers and charts. */
const draft = async (id: string) => ({ markdown: (await read(id)).markdown, data: await store.loadDeckData(id) });
const versions = (id: string) => db.select().from(deckVersions).where(eq(deckVersions.deckId, id)).orderBy(asc(deckVersions.version));

async function acts<T>(who: string, run: () => Promise<{ ok: true; value?: T } | { ok: false; error: unknown }>): Promise<T> {
  const { value } = await actAs(who, run);
  assert.ok(value!.ok, JSON.stringify(value));
  return value!.value as T;
}
const type = async (who: string, id: string, markdown: string) => { await acts(who, async () => slides.saveReportText(id, markdown, markOf((await read(id)).markdown))); };
const restore = (who: string, id: string, version: number) => acts(who, async () => slides.restoreSlidesVersion(id, version, markOf((await read(id)).markdown)));
const turn = (deck: Deck, slideIndex: number | null, written: string[]) => store.saveTurn({
  deck, org, userId: "a", instruction: "改一下", slideIndex, slides: written, values: [], charts: [], reply: "已改好", lang: null, noticeLang: "zh", rejected: [], userText: "",
});
const byConnector = async (id: string, change: object) => {
  const m = { user: { id: "a", email: "a@example.com", name: "甲" }, org, member: (await db.select().from(members).where(eq(members.userId, "a")))[0] };
  await connector.updatePage(m as never, { id, revision: (await read(id)).updatedAt.toISOString(), ...change });
};

/** Slides the AI wrote as version 1, with a text and a number changed by hand since. */
async function typedOver() {
  const [blank] = await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: "" }).returning();
  await db.insert(deckValues).values({ deckId: blank.id, key: "days", data: DAYS });
  await db.insert(deckCharts).values({ deckId: blank.id, key: "trend", data: TREND });
  await turn(blank, null, PAGES);
  await type("a", blank.id, TYPED);
  const { value } = await actAs("a", () => slides.updateValue(blank.id, "days", 45, 30));
  assert.ok(value!.ok);
  const by = await draft(blank.id);
  assert.equal(by.markdown, TYPED);
  assert.equal(by.data.values.days.value, 45);
  assert.ok(by.data.charts.trend);
  assert.equal((await versions(blank.id)).length, 1);
  return { id: blank.id, by };
}

const REPLACES: Record<string, { note: string; run: (id: string) => Promise<unknown> }> = {
  "the AI writes the whole deck": { note: "kept:before-ai", run: async (id) => turn(await read(id), null, ["# AI 写的"]) },
  "the AI writes one slide": { note: "kept:before-ai", run: async (id) => turn(await read(id), 0, ["# AI 写的"]) },
  "a failed request is tried again": {
    note: "kept:before-ai", run: async (id) => {
      const [failed] = await db.insert(deckMessages).values({ deckId: id, userId: "a", role: "user", content: "全部重写" }).returning();
      const { value } = await actAs("a", async () => {
        const res = await chat.POST(new NextRequest(`http://localhost:3000/api/slides/${id}/chat`, { method: "POST", body: JSON.stringify({ message: "全部重写", slideIndex: null, retryOf: failed.id }) }), { params: Promise.resolve({ id }) });
        return res.text();
      });
      assert.match(value!, /event: done/);
    },
  },
  "an earlier version is restored": { note: "kept:before-restore", run: (id) => restore("a", id, 1) },
  "the connector writes the whole deck": { note: "kept:before-ai", run: (id) => byConnector(id, { slides: ["# Claude 写的"] }) },
  "the connector writes one slide": { note: "kept:before-ai", run: (id) => byConnector(id, { slide: { number: 1, markdown: "# Claude 写的" } }) },
  "the connector writes a number": { note: "kept:before-ai", run: (id) => byConnector(id, { values: [{ key: "days", label: "交期", value: 60, unit: "天" }] }) },
};
for (const [what, { note, run }] of Object.entries(REPLACES)) test(`${what}: what was typed is a version, and comes back from it word for word`, async () => {
  const { id, by } = await typedOver();
  await run(id);
  const replaced = await draft(id);
  assert.notDeepEqual(replaced, by);
  const [, kept, now, ...more] = await versions(id);
  assert.equal(more.length, 0);
  assert.deepEqual({ markdown: kept.markdown, data: kept.data }, by);
  assert.equal(kept.note, note);
  assert.equal((await read(id)).currentVersionId, now.id);
  // back to it, and forth again
  await restore("a", id, kept.version);
  assert.deepEqual(await draft(id), by);
  await restore("a", id, now.version);
  assert.deepEqual(await draft(id), replaced);
  assert.equal((await versions(id)).filter((v) => v.note?.startsWith("kept:")).length, 1);
});

test("nothing is kept twice: the AI writing again and again leaves only its own versions", async () => {
  const { id } = await typedOver();
  await turn(await read(id), null, ["# AI 一"]);
  await turn(await read(id), null, ["# AI 二"]);
  await byConnector(id, { slides: ["# Claude 三"] });
  assert.deepEqual((await versions(id)).map((v) => v.note), ["改一下", "kept:before-ai", "改一下", "改一下", "来自 Claude"]);
});

test("a first draft has nothing before it, and a new name alone replaces nothing", async () => {
  const { id } = await typedOver();
  await byConnector(id, { title: "新名字" });
  assert.equal((await versions(id)).some((v) => v.note?.startsWith("kept:")), false);
});

test("only a number was typed: it is kept too", async () => {
  const [row] = await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: "" }).returning();
  await db.insert(deckValues).values({ deckId: row.id, key: "days", data: DAYS });
  await turn(row, null, ["# 交期 {{v:days}}"]);
  await actAs("a", () => slides.updateValue(row.id, "days", 45, 30));
  const by = await draft(row.id);
  assert.equal(by.data.values.days.value, 45);
  await turn(await read(row.id), null, ["# 没有数字了"]);
  const [, kept] = await versions(row.id);
  assert.deepEqual({ markdown: kept.markdown, data: kept.data }, by);
  await restore("a", row.id, kept.version);
  assert.deepEqual(await draft(row.id), by);
});

test("someone else types while the AI writes another slide: both are there, and what they typed is a version as well", async () => {
  const { id } = await typedOver();
  const given = await read(id);
  const theirs = TYPED.replace("第三页丙", "第三页丙（乙手写的）");
  await type("b", id, theirs);
  await turn(given, 0, ["# AI 写的"]);
  const { markdown } = await draft(id);
  assert.ok(markdown.includes("# AI 写的") && markdown.includes("（乙手写的）"), markdown);
  assert.ok((await versions(id)).some((v) => v.markdown === theirs));
});

test("two save in the same moment: whichever comes second, what was typed is in the draft or in a version", async () => {
  const { id, by } = await typedOver();
  const deck = await read(id);
  const theirs = TYPED.replace("第三页丙", "第三页丙（乙手写的）");
  await Promise.allSettled([turn(deck, null, ["# AI 写的"]), restore("a", id, 1), type("b", id, theirs)]);
  const everywhere = [(await read(id)).markdown, ...(await versions(id)).map((v) => v.markdown)];
  assert.ok(everywhere.includes(by.markdown) || everywhere.includes(theirs), everywhere.join("\n=====\n"));
  assert.ok(everywhere.some((m) => m.includes("手写的")));
  const numbers = (await versions(id)).map((v) => v.version);
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1));
});

test("the connector's content is refused: neither the draft nor the list of versions has changed", async () => {
  const { id, by } = await typedOver();
  await assert.rejects(byConnector(id, { slides: ["# {{v:nowhere}}"] }));
  assert.deepEqual(await draft(id), by);
  assert.equal((await versions(id)).length, 1);
});

for (const what of ["the AI writes the whole deck", "the AI writes one slide", "an earlier version is restored", "the connector writes the whole deck", "the connector writes one slide"]) test(`${what}, but what was typed cannot be kept: it fails, and what was typed is still the draft`, async () => {
  const { id, by } = await typedOver();
  await db.execute(sql`create function refuse_kept() returns trigger language plpgsql as $$ begin raise exception 'no room'; end $$`);
  await db.execute(sql`create trigger refuse_kept before insert on deck_versions for each row when (new.note like 'kept:%') execute function refuse_kept()`);
  try {
    await assert.rejects(REPLACES[what].run(id));
  } finally {
    await db.execute(sql`drop trigger refuse_kept on deck_versions`);
    await db.execute(sql`drop function refuse_kept()`);
  }
  assert.deepEqual(await draft(id), by);
  assert.equal((await versions(id)).length, 1);
});

test("a free page has no draft beside its versions: after the AI, the connector and going back, each page it had comes back word for word", async () => {
  const page = (words: string) => `<!DOCTYPE html>\n<html lang="zh-CN"><head><title>网页</title></head><body><p>${words}  “引号” 🚲</p></body></html>`;
  const [{ id }] = await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "page", title: "网页", lang: "zh-CN", markdown: "" }).returning();
  const now = async () => (await db.select({ html: deckVersions.html }).from(deckVersions).innerJoin(decks, eq(decks.currentVersionId, deckVersions.id)).where(eq(decks.id, id)))[0].html;
  const shown: string[] = [];
  const step = async (run: () => Promise<unknown>) => { await run(); shown.push(await now()); };
  const back = async (version: number) => acts("a", async () => pages.restorePageVersion(id, (await versions(id))[version - 1].id));
  await step(async () => createPageVersion(await read(id), page("第一稿"), "a", "做一个", null));
  await step(async () => { const deck = await read(id); await createPageVersion(deck, page("AI 改写"), "a", "改一下", deck.currentVersionId, { text: "好", notices: [] }); });
  await step(() => byConnector(id, { html: page("Claude 改写") }));
  await step(() => back(1));
  assert.equal(shown[3], page("第一稿"));
  assert.deepEqual((await versions(id)).map((v) => v.html), shown);
  for (const [i, html] of shown.entries()) {
    await back(i + 1);
    assert.equal(await now(), html);
  }
});
