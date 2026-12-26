// In Chinese the interface says 起订量, in English MOQ. What a table, a stored card or a prompt says stays as it is.
import { actAs } from "../test-session";
import { migrated } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { db } from "../db";
import { knowledgeFiles, members, orgs, productCards, users } from "../db/schema";
import { GUIDES } from "../guides";
import { DICT } from "../i18n/dict";
import { cardLine } from "./cards";
import { COL } from "./table-header";

const card = { id: "c", orgId: "org", model: "K-200", name: "封边机", specs: {}, moq: { value: "30 套" } };
let page: typeof import("../../app/(admin)/knowledge/page");
before(async () => {
  await migrated();
  page = await import("../../app/(admin)/knowledge/page");
  await db.insert(users).values([{ id: "a", email: "a@example.com", lang: "en" }, { id: "z", email: "z@example.com", lang: "zh" }]);
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values([{ orgId: "org", userId: "a", role: "admin" }, { orgId: "org", userId: "z", role: "admin" }]);
  await db.insert(knowledgeFiles).values({ orgId: "org", name: "a.csv", kind: "csv", uploadedBy: "a" });
  await db.insert(productCards).values([card, { ...card, id: "d", model: "K-300", moq: null }]);
});

const router = { refresh() {}, replace() {}, push() {} } as unknown as AppRouterInstance;
async function cards(who: string) {
  const { value } = await actAs(who, () => page.default({ searchParams: Promise.resolve({ tab: "cards" }) }));
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router }, value)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

test("the product cards say 起订量 in Chinese and MOQ in English", async () => {
  const zh = await cards("z"), en = await cards("a");
  assert.match(zh, /起订量 30 套/);
  assert.match(zh, /缺少价格 \/ 起订量 \/ 交期/);
  assert.equal(zh.match(/起订量/g)?.length, 5, "on a card, on one without details, in both edit forms and in the form for a new card");
  assert.doesNotMatch(zh, /MOQ/);
  assert.match(en, /MOQ 30 套/);
  assert.match(en, /missing price \/ MOQ \/ lead time/);
  assert.doesNotMatch(en, /起订量/);
});

test("no Chinese text of the interface or its guides says MOQ", () => {
  const guides = GUIDES.flatMap((g) => [g.tag, g.title, g.note, g.intro, ...g.steps.flatMap((s) => [s.title, s.body]), ...g.tips].map((text) => text.zh));
  assert.deepEqual([...Object.keys(DICT).filter((k) => /[一-鿿]/.test(k)), ...guides].filter((zh) => /moq/i.test(zh)), []);
});

test("a table column is known by either name, and the prompt still says moq", () => {
  for (const name of ["MOQ", "moq (pcs)", "起订量", "起订量（套）"]) assert.match(name, COL.moq);
  const line = JSON.parse(cardLine({ ...card, category: null, description: null, priceRange: null, certs: null, leadTime: null, packing: null }));
  assert.deepEqual(line.facts, { name: "封边机", moq: "30 套" });
});
