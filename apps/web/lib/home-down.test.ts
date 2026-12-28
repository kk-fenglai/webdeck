// What the home page says while the AI cannot be used, and whether one can still send. The box is the one the real page
// makes from the run log and the key, in the tab of ./test-studio; sending makes a real project.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { db } from "./db";
import { decks, generations, members, orgs, users } from "./db/schema";
import { firstTurnKey } from "./first-turn";
import type { Lang } from "./i18n/core";

const WORDS = {
  zh: {
    refused: "目前官网有问题，AI 可能写不了。你可以照常发送试试，写好的文字会保留。",
    noKey: "AI 暂时用不了，现在不能生成。这不是你的问题，请稍后再来；如果一直这样，请联系技术支持。你也可以新建工程自己写。你写的文字会保留在这个浏览器里，文件到时需要重新添加。",
    ask: "给德国客户介绍我们的橱柜",
  },
  en: {
    refused: "There's a problem with our website right now, so the AI may not be able to write. You can still try sending. Your text will be kept.",
    noKey: "The AI isn't available right now, so nothing can be generated. You did nothing wrong. Please come back later, and contact technical support if this keeps happening. You can also start a project and write it yourself.The text you write is kept in this browser. Files will need to be added again.",
    ask: "Introduce our cabinets to a buyer",
  },
};
let org: string, user: string;
before(async () => {
  await migrated();
  // read once, when the client is loaded, which the studio tab does too; the pages below ask about a site that calls a real model
  delete process.env.WEBDECK_AI_MOCK;
  [{ id: user }] = await db.insert(users).values({ email: "a@example.com" }).returning();
  [{ id: org }] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  await db.insert(members).values({ orgId: org, userId: user, role: "admin" });
});
beforeEach(async () => {
  mock.method(console, "error", () => {});
  process.env.OPENAI_API_KEY = "fake-key";
  await db.delete(generations);
  await db.delete(decks);
});

/** The last call to the model: it worked, or was refused for the site's own reason. */
const lastCall = async (worked: boolean) => {
  const { MODEL } = await import("./ai/client");
  await db.insert(generations).values({ orgId: org, kind: "report", model: MODEL, ...(worked ? { status: "ok" } : { status: "failed", error: { code: "ai.unavailable" } }) }); // kind-audit:ok
};
const composerIn = (node: ReactNode): ReactElement | undefined => {
  for (const n of Children.toArray(node)) if (isValidElement<{ children?: ReactNode }>(n)) {
    const found = typeof n.type === "function" && n.type.name === "Composer" ? n : composerIn(n.props.children);
    if (found) return found;
  }
};
const homeTab = async (lang: Lang) => (await import("./test-studio")).openTab("slides", {}, { lang, me: user, screen: async () => {
  const { default: Home } = await import("../app/(admin)/home/page");
  const { value } = await actAs(user, () => Home({ searchParams: Promise.resolve({}) }), { cookies: { lang } });
  return composerIn(value) ?? assert.fail("the home page has no box");
} });
const made = () => db.select({ id: decks.id, title: decks.title }).from(decks);
const sent = async (tab: Awaited<ReturnType<typeof homeTab>>) => {
  await actAs(user, async () => {
    await tab.send();
    for (let i = 0; i < 100 && !tab.local.items.has(firstTurnKey(user, (await made())[0]?.id)); i++) await tab.does(() => {});
  });
  const [project] = await made();
  return project && (JSON.parse(tab.local.items.get(firstTurnKey(user, project.id)) ?? "null") as { message: string } | null)?.message;
};

for (const lang of ["zh", "en"] as const) {
  const { refused, noKey, ask } = WORDS[lang];

  test(`${lang}: the AI is refused: the home page says so beside the box, keeps the text and lets one send it`, async () => {
    await lastCall(false);
    const tab = await homeTab(lang);
    assert.equal(tab.boxNote(), refused);
    await tab.type(ask);
    assert.ok(tab.canSend());
    await tab.reload();
    assert.deepEqual([tab.boxNote(), tab.box(), tab.canSend()], [refused, ask, true]);
    assert.equal(await sent(tab), ask);
    await tab.leave();
  });

  test(`${lang}: once a call works the notice is gone at the next load`, async () => {
    await lastCall(false);
    const tab = await homeTab(lang);
    assert.equal(tab.boxNote(), refused);
    await lastCall(true);
    await tab.reload();
    assert.equal(tab.boxNote(), null);
    assert.ok(!tab.text().includes(refused));
    await tab.type(ask);
    assert.ok(tab.canSend());
    await tab.leave();
  });

  test(`${lang}: without a key it names technical support, and sending stays locked`, async () => {
    delete process.env.OPENAI_API_KEY;
    const tab = await homeTab(lang);
    assert.equal(tab.boxNote(), noKey);
    await tab.type(ask);
    assert.ok(!tab.canSend());
    // Enter sends the form without the button
    await actAs(user, () => tab.send());
    assert.deepEqual(await made(), []);
    assert.equal(tab.box(), ask);
    await tab.leave();
  });
}
