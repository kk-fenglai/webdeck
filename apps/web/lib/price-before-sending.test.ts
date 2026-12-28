// Where people ask Allpage's AI to write, they read what they have left and about what one costs, and why it cannot start;
// with charging off nothing of it is there. The site's own pages and actions on a real database, in the tab of ./test-studio.
import { actAs, form, shown } from "./test-session";
import { migrated } from "./db/test-db";
import { openTab, type Kind, type Tab } from "./test-studio";
import test, { afterEach, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { accountUsage, deckMessages, deckPermissions, decks, deckVersions, members, orgs, users } from "./db/schema";
import { firstTurnKey } from "./first-turn";
import { translate, type Lang } from "./i18n/core";
import { msg } from "./i18n/errors";
import { topUp } from "./ledger";
import type { Money } from "./receipt";
import type { VersionRow } from "./slides/version-list";

const SAYS = {
  zh: {
    left: "余额 $7.58", little: "余额只剩 $0.78", free: "做一份大概 $0.50 到 $1.00，含改两次", paid: "做一份大概 $0.40 到 $0.80，含改两次",
    short: "余额不够，Allpage 的 AI 写不了。请到「设置 → 余额」充值，再试一次。你也可以让自己的 AI 写好网页，免费粘贴进来。",
    links: ["设置 → 余额", "免费粘贴进来"], unfinished: "上次没有写完", retry: "未完成，重试", restore: "回退不退钱。", translate: "翻译现在不收费。",
    more: "材料越多、写得越长、配图越多就越贵。", notCharged: "翻译、读文件、提取产品卡片现在不收费。", told: "余额低于 $1.00 时，页面上会提醒，也会发一封邮件到 a@example.com。",
  },
  en: {
    left: "Balance $7.58", little: "Only $0.78 left", free: "About $0.50 to $1.00 for one, with two rounds of changes", paid: "About $0.40 to $0.80 for one, with two rounds of changes",
    short: "Your balance is too low for Allpage's AI to write. Add money under Settings → Balance, then try again. You can also have your own AI write the page and paste it in for free.",
    links: ["Settings → Balance", "paste it in for free"], unfinished: "", retry: "", restore: "Restoring an earlier version does not give money back.", translate: "Translating is free for now.",
    more: "More material, longer text and more pictures cost more.", notCharged: "Translating, reading files and making product cards are free for now.", told: "When less than $1.00 is left, the page tells you and a mail goes to a@example.com.",
  },
};
SAYS.en.unfinished = translate("en", "上次没有写完");
SAYS.en.retry = translate("en", "未完成，") + translate("en", "重试");
/** Every sentence and number about money that this adds. */
const MONEY = /余额|充值|含改两次|不收费|不退钱|越贵|balance|rounds of changes|for free|free for now|money back|\$\d/i;
const LANGS = ["zh", "en"] as const, KINDS = ["slides", "page"] as const;
const ASK = "给德国客户介绍我们的橱柜";
const times = (all: string, part: string) => all.split(part).length - 1;

const LOTS: Money = { left: 7_580_000, from: 500_000, to: 1_000_000, low: false, short: null };
/** A turn that ended well, as either studio hears it. */
const DONE = [{ event: "turn", data: { messageId: "m" } }, { event: "reply", data: { text: "ok" } }, { event: "done", data: { markdown: "# 新", mark: "m2", data: { values: {}, charts: {} }, versionId: "v", notices: [], receipt: null } }];

type Page = (o: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) => Promise<ReactNode>;
const studios = {} as Record<Kind, Page>;
let payments = 0;
const add = (micros: number, userId = "a") => topUp({ userId, micros, paymentId: `test:${++payments}`, reason: "test" });
const spend = (micros: number) => db.execute(sql`select post_to_ledger('a', 'charge', ${-micros}::bigint, ${`charge:t${++payments}`}, 'test', ${`t${payments}`})`);

before(async () => {
  await migrated();
  studios.slides = (await import("../app/(studio)/slides/[id]/page")).default as Page;
  studios.page = (await import("../app/(studio)/pages/[id]/page")).default as Page;
  await db.insert(users).values([{ id: "a", email: "a@example.com" }, { id: "b", email: "b@example.com" }]);
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values([{ orgId: "org", userId: "a", role: "admin" }, { orgId: "org", userId: "b", role: "rep" }]);
});
beforeEach(async () => {
  process.env.BILLING_ENABLED = "1";
  mock.method(console, "error", () => {});
  await db.execute(sql`truncate ledger, balances`);
  await db.delete(accountUsage); await db.delete(decks);
  await db.update(users).set({ plan: "free" });
});
afterEach(() => { delete process.env.BILLING_ENABLED; mock.restoreAll(); });

const find = (node: ReactNode, name: string): ReactElement | undefined => {
  for (const n of Children.toArray(node)) if (isValidElement<{ children?: ReactNode }>(n)) {
    const found = typeof n.type === "function" && n.type.name === name ? n : find(n.props.children, name);
    if (found) return found;
  }
};
const homeTab = (lang: Lang) => openTab("slides", {}, { lang, me: "a", screen: async () => {
  const { default: Home } = await import("../app/(admin)/home/page");
  return find((await actAs("a", () => Home({ searchParams: Promise.resolve({}) }), { cookies: { lang } })).value, "Composer") ?? assert.fail("the home page has no box");
} });
/** What the server gives a studio. Its dialogs' server parts are left out: a browser gets those ready made. */
const given = async (kind: Kind, id: string, lang: Lang = "zh", as = "a") =>
  (await actAs(as, () => studios[kind]({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }), { cookies: { lang } })).value as ReactElement<{ money?: Money | null }>;
const studioTab = (kind: Kind, id: string, lang: Lang) => openTab(kind, {}, { lang, me: "a", screen: async () => cloneElement(await given(kind, id, lang) as ReactElement<{ slots: null }>, { slots: null }) });
async function project(kind: Kind, written = false) {
  const [deck] = await db.insert(decks).values({ orgId: "org", ownerId: "a", kind, title: "报价", lang: "zh-CN", markdown: written && kind === "slides" ? "# 报价" : "" }).returning();
  if (written) {
    const versions = await db.insert(deckVersions).values([1, 2].map((version) => ({ deckId: deck.id, version, markdown: "# 报价", html: "<!DOCTYPE html><html><body><h1>报价</h1></body></html>", createdBy: "a", ...(version === 1 ? { note: "kept:before-ai" } : {}) }))).returning();
    await db.update(decks).set({ currentVersionId: versions[1].id }).where(eq(decks.id, deck.id));
  }
  return deck.id;
}
/** A message the AI never answered. */
const unanswered = (deckId: string) => db.insert(deckMessages).values({ deckId, role: "user", content: "写一份报价", attachments: [] });
const made = () => db.select({ id: decks.id }).from(decks);
/** Presses send on the home page, lets the files through, and waits until the project stands or the box is back. */
const sends = (tab: Tab) => actAs("a", async () => {
  await tab.send();
  for (let i = 0; i < 100; i++) {
    if (tab.withClass("truncate").every((n) => n.textContent !== "正在创建…" && n.textContent !== translate("en", "正在创建…"))) return;
    if (tab.local.items.has(firstTurnKey("a", (await made())[0]?.id))) return;
    await tab.uploaded().catch(() => {});
    await tab.does(() => {});
  }
  assert.fail("sending did not end");
});

for (const lang of LANGS) {
  const says = SAYS[lang];

  test(`${lang}: beside the box, on the home page and in both studios, stand the balance and about what one costs`, async () => {
    await add(7_580_000);
    const home = await homeTab(lang);
    assert.ok(home.text().includes(`${says.left} · ${says.free}`), home.text());
    await db.update(users).set({ plan: "paid" }).where(eq(users.id, "a"));
    await home.reload();
    assert.ok(home.text().includes(`${says.left} · ${says.paid}`), home.text());
    assert.doesNotMatch(home.text(), /token|markup|倍数|成本|our cost/i);
    await home.leave();
    for (const kind of KINDS) for (const written of [false, true]) {
      const tab = await studioTab(kind, await project(kind, written), lang);
      assert.equal(times(tab.text(), `${says.left} · ${says.paid}`), 1, tab.text());
      const link = tab.element(says.left).props as Record<string, unknown>;
      assert.deepEqual([link.href, link.target], ["/settings/balance", "_blank"]);
      assert.ok(!tab.text().includes(says.short));
      await tab.leave();
    }
  });

  test(`${lang}: less than a dollar stands out, a whole one does not`, async () => {
    await add(1_000_000);
    const tab = await homeTab(lang), bold = () => tab.withClass("font-semibold").map((n) => n.textContent);
    assert.ok(tab.text().includes(translate(lang, "余额 {amount}", { amount: "$1.00" })) && !bold().some((s) => s.includes("$")), tab.text());
    await spend(1);
    await tab.reload();
    assert.ok(bold().includes(translate(lang, "余额只剩 {amount}", { amount: "$1.00" })), tab.text());
    await spend(219_999);
    await tab.reload();
    assert.ok(bold().includes(says.little));
    await tab.leave();
  });

  for (const kind of KINDS) test(`${lang}, ${kind}: too little on the home page: said before sending; no project is made, the text and the file stay, and money added in another tab is enough`, async () => {
    await add(50_000);
    const tab = await homeTab(lang);
    assert.equal(times(tab.text(), says.short), 1);
    assert.deepEqual(says.links.map((name) => { const { href, target, rel } = tab.element(name).props as Record<string, unknown>; return [href, target, rel]; }),
      [["/settings/balance", "_blank", "noopener"], ["/pages/import", "_blank", "noopener"]]);
    if (kind === "page") await tab.does(() => tab.element(translate(lang, "自由页面")).props.onClick!({}));
    await tab.type(ASK);
    await tab.attach("价格.csv");
    assert.ok(tab.canSend(), "sending is not locked: money may have come meanwhile");
    await sends(tab);
    assert.deepEqual([(await made()).length, (await db.select().from(accountUsage)).length, tab.entries(), tab.box()], [0, 0, 1, ASK]);
    assert.ok(tab.text().includes("价格.csv"));
    assert.equal(times(tab.text(), says.short), 1, "said once");
    await add(1_000_000);
    await sends(tab);
    assert.equal((await made()).length, 1);
    await tab.leave();
  });

  test(`${lang}: spent elsewhere since the home page was read: the answer says it, with its links`, async () => {
    await add(5_000_000);
    const tab = await homeTab(lang), reads = tab.reads();
    await spend(4_950_000);
    await tab.type(ASK);
    await sends(tab);
    assert.equal((await made()).length, 0);
    assert.equal(times(tab.text(), says.short), 1);
    assert.equal(tab.element(says.links[0]).props.href, "/settings/balance");
    assert.equal(tab.reads(), reads + 1, "the balance is read again");
    assert.equal(tab.box(), ASK);
    await tab.leave();
  });

  for (const kind of KINDS) for (const written of [false, true]) test(`${lang}, ${kind}${written ? " with content" : ""}: refused for the balance: the reason is there after a reload too, until there is enough`, async () => {
    await add(50_000);
    const id = await project(kind, written);
    const tab = await studioTab(kind, id, lang);
    await tab.type("写一份报价");
    tab.answers.push({ events: [{ event: "turn", data: { messageId: "m" } }, { event: "error", data: { message: msg("balance.low") } }] });
    const reads = tab.reads();
    await tab.send();
    assert.equal(tab.reads(), reads + 1, "the balance is read again");
    await unanswered(id);
    const middle = () => tab.withClass("min-w-0").filter((n) => n.tagName === "SPAN").map((n) => n.textContent).find((s) => s.startsWith(says.unfinished));
    for (const reloaded of [false, true]) {
      if (reloaded) await tab.reload();
      assert.equal(middle(), `${says.unfinished} · ${says.short}`);
      assert.equal(times(tab.text(), says.short), 2, "in the middle, and by the box, which a phone keeps in a drawer; not in the conversation as well");
      assert.ok(tab.text().includes(says.retry));
    }
    await add(1_000_000);
    await tab.reload();
    assert.equal(middle(), says.unfinished);
    assert.ok(!tab.text().includes(says.short) && tab.text().includes(says.retry));
    await tab.leave();
  });

  for (const kind of KINDS) test(`${lang}, ${kind}: once a turn has been paid the balance beside the box is the new one`, async () => {
    const tab = await openTab(kind, { money: LOTS }, { lang });
    assert.ok(tab.text().includes(says.left));
    await tab.type("x");
    tab.answers.push(async () => { tab.project.money = { ...LOTS, left: 780_000, low: true }; return { events: DONE }; });
    await tab.send();
    assert.ok(tab.text().includes(says.little) && !tab.text().includes(says.left), tab.text());
    await tab.leave();
  });

  test(`${lang}: going back gives no money back: said in the list of versions, and by the offer to go back`, async () => {
    await add(7_580_000);
    for (const kind of KINDS) {
      const tab = await studioTab(kind, await project(kind, true), lang);
      assert.ok(!tab.text().includes(says.restore));
      await tab.press(translate(lang, "更多")); await tab.press(translate(lang, "版本"));
      assert.equal(times(tab.text(), says.restore), 1, kind);
      await tab.leave();
    }
    const row = (version: number, note: string) => ({ id: `v${version}`, version, note, at: new Date(0).toISOString(), published: false }) as unknown as VersionRow;
    const offer = translate(lang, "AI 改写前的内容存成了第 {n} 版。", { n: 2 });
    for (const money of [LOTS, null]) {
      const tab = await openTab("slides", { markdown: "# 报价", versions: [row(1, "")], currentVersion: 1, money }, { lang });
      await tab.type("x");
      tab.answers.push(async () => { Object.assign(tab.project, { versions: [row(3, "x"), row(2, "kept:before-ai"), row(1, "")], currentVersion: 3 }); return { events: DONE }; });
      await tab.send();
      assert.ok(tab.text().includes(offer), tab.text());
      assert.equal(tab.text().includes(`${offer}${lang === "zh" ? "" : " "}${says.restore}`), money !== null);
      await tab.leave();
    }
  });

  test(`${lang}: the balance page says about what one costs, what makes it dearer and what is not charged`, async () => {
    await add(7_580_000);
    const text = await balancePage(lang);
    for (const s of ["$7.58", says.free, says.more, says.restore, says.notCharged, says.told]) assert.ok(text.includes(s), `${s} in ${text}`);
    assert.doesNotMatch(text, /token|markup|倍数|成本|our cost/i);
  });

  test(`${lang}: with charging off nothing about money is anywhere, also for who has some`, async () => {
    for (const balance of [50_000, 7_530_000]) {
      await add(balance);
      delete process.env.BILLING_ENABLED;
      const home = await homeTab(lang);
      assert.doesNotMatch(home.text(), MONEY);
      await home.leave();
      for (const kind of KINDS) for (const written of [false, true]) {
        const id = await project(kind, written);
        await unanswered(id);
        assert.equal((await given(kind, id, lang)).props.money ?? null, null);
        const tab = await studioTab(kind, id, lang);
        assert.doesNotMatch(tab.text(), MONEY, `${kind} ${written}`);
        await tab.leave();
      }
      assert.doesNotMatch(await languages(lang), MONEY);
      process.env.BILLING_ENABLED = "1";
    }
    assert.ok((await languages(lang)).includes(says.translate));
  });
}

async function balancePage(lang: Lang) {
  const { default: Balance } = await import("../app/(admin)/settings/balance/page");
  return shown((await actAs("a", () => Balance({ searchParams: Promise.resolve({}) }), { cookies: { lang } })).value).join("");
}
async function languages(lang: Lang) {
  const { TranslationsPanel } = await import("../app/(studio)/slides/[id]/translations-panel");
  const [deck] = await db.select().from(decks).where(eq(decks.id, await project("slides", true)));
  return shown((await actAs("a", () => TranslationsPanel({ deck, pub: null, translations: [], pages: [], liveMarkdown: null }), { cookies: { lang } })).value).join("");
}

test("with charging off there is no balance page, and its form saves nothing", async () => {
  const { setMonthlyAlert } = await import("../app/(admin)/settings/balance/actions");
  const { generateMetadata } = await import("../app/(admin)/settings/balance/page");
  const save = () => actAs("a", () => setMonthlyAlert(form({ dollars: "5" })));
  const limit = async () => (await db.select({ limit: users.monthlyAlertMicros }).from(users).where(eq(users.id, "a")))[0].limit;
  assert.equal((await save()).to?.search, "?alert=saved");
  assert.equal(await limit(), 5_000_000);
  delete process.env.BILLING_ENABLED;
  await db.update(users).set({ monthlyAlertMicros: null });
  const missing = (e: unknown) => /;404$/.test(String((e as { digest?: string }).digest));
  await assert.rejects(balancePage("zh"), missing);
  await assert.rejects(save, missing);
  assert.equal(await limit(), null);
  assert.deepEqual((await actAs("a", generateMetadata)).value, {});
});

test("a project somebody will write by hand is made whatever the balance", async () => {
  const [{ startReport }, { startPage }] = await Promise.all([import("../app/(admin)/slides/actions"), import("../app/(admin)/pages/actions")]);
  for (const start of [startReport, startPage]) assert.ok("id" in (await actAs("a", () => start("org", { title: "自己写" }))).value!);
  for (const start of [startReport, startPage]) assert.deepEqual((await actAs("a", () => start("org", { title: "AI 写", aiWrites: true }))).value, { error: { code: "balance.low" } });
  assert.equal((await made()).length, 2);
});

test("in a shared project everybody sees their own balance, and who may only read sees none", async () => {
  await add(7_580_000); await add(2_000_000, "b");
  for (const kind of KINDS) {
    const id = await project(kind, true);
    await db.insert(deckPermissions).values({ deckId: id, principalKind: "user", principalId: "b", level: "edit" });
    assert.deepEqual([(await given(kind, id)).props.money?.left, (await given(kind, id, "zh", "b")).props.money?.left], [7_580_000, 2_000_000]);
    await db.update(deckPermissions).set({ level: "view" }).where(eq(deckPermissions.deckId, id));
    assert.equal((await given(kind, id, "zh", "b")).props.money, null);
  }
});

test("a studio whose own page is being written needs no second ten cents for it", async () => {
  await add(150_000);
  const id = await project("page");
  assert.equal((await given("page", id)).props.money?.short, null);
  await db.update(decks).set({ lockedBy: "a", lockedUntil: new Date(Date.now() + 60_000) }).where(eq(decks.id, id));
  assert.equal((await given("page", id)).props.money?.short, null);
  assert.equal((await given("page", await project("page"))).props.money?.short?.code, "balance.low");
});
