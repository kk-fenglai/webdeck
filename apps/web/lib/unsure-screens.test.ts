// What stands on the screen when something was saved and the answer to it got lost: the real parts of the site in the tab
// of ./test-studio, with the real actions, on a database whose connection breaks after it did what it was asked. Then the
// person does it once more. Real browsers are walked through apart from this.
import { actAs } from "./test-session";
import { COMMIT } from "./db/relay";
import { migrated, relay } from "./db/test-db";
import { ACCESS, openTab } from "./test-studio";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { eq } from "drizzle-orm";
import { ApiTokens } from "@/components/api-tokens";
import { ShareDialog } from "@/components/share-dialog";
import { NewProjectButton, NewProjectDialog } from "@/components/shell/new-project";
import { ReportDataPanel } from "@/components/slides-data-panel";
import { useNumbers } from "@/components/studio/use-numbers";
import { deleteReport } from "../app/(admin)/slides/actions";
import { deleteProject } from "@/components/studio/delete-project";
import { db } from "./db";
import { apiTokens, deckPermissions, decks, deckValues, deckVersions, members, orgs, users } from "./db/schema";
import { makeT, type Lang } from "./i18n/core";
import { msg, sentence, type Message } from "./i18n/errors";

const LANGS = ["zh", "en"] as const;
before(async () => {
  await migrated();
  await db.insert(users).values(["u1", "u2"].map((id) => ({ id, email: `${id}@example.com`, name: id })));
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values(["u1", "u2"].map((userId) => ({ orgId: "org", userId, role: "admin" as const })));
});
const days = { key: "days", label: "Days", value: 30, unit: "" };
let leave = async () => {};
beforeEach(async () => {
  mock.restoreAll();
  mock.method(console, "error", () => {});
  relay.fault = relay.meanwhile = null;
  await leave();
  leave = async () => {};
  await db.delete(decks); await db.delete(apiTokens);
  await db.insert(decks).values({ id: "d1", orgId: "org", ownerId: "u1", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: "# 封面\n", visibility: "org" });
  await db.insert(deckValues).values({ deckId: "d1", key: "days", data: days as never });
});
const as = (name: string, run: () => Promise<void>) => test(name, async () => { await actAs("u1", run); });
/** The database runs a statement like `on`, and its connection breaks before it says so. What a transaction did before its commit is undone then. */
const breaks = async (on: RegExp, run: () => Promise<unknown>) => { relay.fault = { how: "cut", on }; try { await run(); } finally { relay.fault = null; } };
const row = async () => (await db.select().from(decks).where(eq(decks.id, "d1")))[0];
const stored = async () => ((await db.select().from(deckValues))[0].data as { value: number }).value;
const wait = async (tab: Awaited<ReturnType<typeof openTab>>, what: string, is: () => unknown) => { for (const end = Date.now() + 6000; !is();) { assert.ok(Date.now() < end, `${what}\n${tab.text()}`); await tab.does(() => new Promise((r) => setTimeout(r, 40))); } };
const SAVED_NOT = /(?<!有)没有(?:保存|存上|移除|删)|没存|保存失败|删除失败|创建失败|还没保存|[Nn]ot saved|[Cc]ould ?n[o']t|not removed|not deleted/;
const denies = (text: string) => assert.doesNotMatch(text, SAVED_NOT);

async function panel(lang: Lang) {
  function Screen() {
    const numbers = useNumbers({ deckId: "d1", userId: "u1", initial: { values: { days }, charts: {} } as never, onSaved: () => {}, textSent: () => Promise.resolve() });
    return createElement(ReportDataPanel, { index: 0, slide: "# {{v:days}}", data: numbers.data, files: {}, people: {}, canEdit: true, typed: numbers.typed, onTyped: numbers.type, onSave: (k: string, d?: boolean) => void numbers.save(k, d) });
  }
  const tab = await openTab("slides", {}, { lang, screen: async () => createElement(Screen) });
  leave = tab.leave;
  const box = () => tab.field("Days").props as unknown as { value: string; disabled: boolean; onChange: (e: object) => void; onBlur: (e: object) => void };
  const wanted = async () => { await tab.does(() => box().onBlur({})); await wait(tab, "still saving", () => !box().disabled); };
  return { tab, box, types: (value: string) => tab.does(() => box().onChange({ target: { value } })), leaves: wanted };
}

for (const lang of LANGS) as(`${lang}, a number: saved and the answer lost, not saved, and then once more`, async () => {
  const s = await panel(lang);
  await s.types("45");
  await breaks(COMMIT, s.leaves);
  assert.equal(await stored(), 45);
  assert.ok(s.tab.text().includes(sentence(lang, msg("save.unknown"))), s.tab.text());
  denies(s.tab.text().replace(sentence(lang, msg("save.unknown")), ""));
  assert.equal(s.box().value, "45", "what was typed is still there");
  await s.leaves();
  assert.ok(!s.tab.text().includes(sentence(lang, msg("save.unknown"))));
  assert.equal(await stored(), 45);
  await s.types("60");
  await breaks(/update "deck_values"/, s.leaves);
  assert.equal(await stored(), 45);
  assert.ok(s.tab.text().includes(sentence(lang, msg("save.failed"))), "it was certainly not saved, and it says so");
});

as("a number that is saved is never called unsaved because the numbers could not be read again", async () => {
  const s = await panel("zh");
  await s.types("45");
  relay.meanwhile = { on: COMMIT, run: async () => { relay.fault = { how: "cut", on: /from "deck_values"/ }; } };
  await s.leaves();
  relay.meanwhile = relay.fault = null;
  assert.equal(await stored(), 45);
  assert.equal(s.tab.text().match(/保存/g), null, s.tab.text());
});

/** The studio at the slides, as a person who writes in the text panel. */
async function studio(lang: Lang = "zh", more: object = {}) {
  const tab = await openTab("slides", { ...more, markdown: (await row()).markdown, changedAt: (await row()).updatedAt.toISOString() }, { lang });
  leave = tab.leave;
  await tab.press(lang === "zh" ? "高级" : "Advanced");
  const box = () => tab.slideBox();
  return {
    tab, has: (name: string) => { try { tab.attr(name, "type"); return true; } catch { return false; } },
    types: (value: string) => tab.does(() => { const b = Object.assign(box(), { value, selectionStart: value.length, selectionEnd: value.length }); tab.focus(b); (b.props.onChange as (e: object) => void)({ target: b, currentTarget: b, nativeEvent: { inputType: "insertText", data: value.at(-1), isComposing: false } }); }),
  };
}

for (const lang of LANGS) as(`${lang}, a number in the studio: the bar above does not call it unsaved either, and once it is certain it does`, async () => {
  const markdown = "# Offer {{v:days}} days\n";
  await db.update(decks).set({ markdown });
  const { tab } = await studio(lang, { data: { values: { days }, charts: {} } }), t = makeT(lang);
  await tab.press("1Offer 30 days");
  await tab.press(t("数据"));
  const box = () => tab.field("Days").props as unknown as { disabled: boolean; onChange: (e: object) => void; onBlur: (e: object) => void };
  const types = async (value: string) => { await tab.does(() => box().onChange({ target: { value } })); await tab.does(() => box().onBlur({})); await wait(tab, "still saving", () => !box().disabled); };
  await breaks(COMMIT, () => types("45"));
  assert.equal(await stored(), 45);
  denies(tab.text().replace(sentence(lang, msg("save.unknown")), ""));
  assert.ok(tab.text().includes(t("不确定有没有保存")), tab.text());
  await breaks(/update "deck_values"/, () => types("60"));
  assert.ok(!tab.text().includes(t("不确定有没有保存")) && tab.text().includes(t("还没保存")), tab.text());
});

for (const lang of LANGS) as(`${lang}, slides somebody writes: saved and the answer lost; saving again is no conflict and changes nothing`, async () => {
  const s = await studio(lang), again = lang === "zh" ? "再保存一次" : "Save again", unsure = sentence(lang, msg("form.unanswered"));
  await breaks(COMMIT, async () => { await s.types("# 新的封面"); await wait(s.tab, "nobody is told", () => s.tab.text().includes(unsure)); });
  assert.equal((await row()).markdown.trim(), "# 新的封面");
  denies(s.tab.text().replaceAll(unsure, ""));
  await s.tab.press(again);
  await wait(s.tab, "it is not saved", () => s.tab.state() === (lang === "zh" ? "已保存" : "Saved"));
  assert.ok(!s.tab.text().includes(unsure) && !s.has("用我的"));
  assert.equal((await db.select().from(deckVersions)).length, 0);
});

as("a step that needs the text saved stops, and does not say that the text was not saved", async () => {
  const s = await studio();
  await s.types("# 新的封面");
  await s.tab.press("AI");
  await breaks(COMMIT, async () => { await s.tab.type("写长一点"); await s.tab.send(); await wait(s.tab, "it goes on", () => s.has("重新保存并继续")); });
  assert.ok(s.tab.text().includes("不能确定刚才的修改有没有存上，所以这一步先停下了，免得漏掉它们。"));
  denies(s.tab.text());
});

for (const side of ["用我的", "用最新的"] as const) as(`both changed the same slide, "${side}", and the answer is lost: nothing says that it was not saved, and once more makes no second version`, async () => {
  const s = await studio();
  await db.update(decks).set({ markdown: "# 同事的封面\n", updatedAt: new Date() }).where(eq(decks.id, "d1"));
  await s.types("# 我的封面");
  await wait(s.tab, "nobody is asked", () => s.has(side));
  assert.match(s.tab.text(), /你的修改还没有保存，要留哪一份/);
  const unsure = sentence("zh", msg(side === "用我的" ? "save.unknown" : "step.unknown"));
  await breaks(COMMIT, async () => { await s.tab.press(side); await wait(s.tab, "nobody is told", () => s.tab.text().includes(unsure)); });
  denies(s.tab.text().replaceAll(unsure, ""));
  assert.equal((await db.select().from(deckVersions)).length, 1);
  await s.tab.press(side);
  await wait(s.tab, "still asked", () => !s.has(side));
  assert.deepEqual([(await row()).markdown.trim(), (await db.select().from(deckVersions)).map((v) => v.markdown.trim())], side === "用我的" ? ["# 我的封面", ["# 同事的封面"]] : ["# 同事的封面", ["# 我的封面"]]);
});

as("nobody knows whether the choice was saved, and somebody else changed the slide again: the next choice asks about that, and is unsure of nothing", async () => {
  const s = await studio(), unsure = sentence("zh", msg("save.unknown"));
  await db.update(decks).set({ markdown: "# 同事的封面\n", updatedAt: new Date() });
  await s.types("# 我的封面");
  await wait(s.tab, "nobody is asked", () => s.has("用我的"));
  await breaks(COMMIT, async () => { await s.tab.press("用我的"); await wait(s.tab, "nobody is told", () => s.tab.text().includes(unsure)); });
  await db.update(decks).set({ markdown: "# 同事又改了\n", updatedAt: new Date() });
  await s.tab.press("用我的");
  await wait(s.tab, "still unsure", () => !s.tab.text().includes(unsure));
  assert.match(s.tab.text(), /你的修改还没有保存，要留哪一份/);
  assert.equal((await row()).markdown.trim(), "# 同事又改了");
});

for (const lang of LANGS) as(`${lang}, sharing: the choice is made and the answer lost`, async () => {
  const tab = await openTab("slides", {}, { lang, screen: async () => createElement(ShareDialog, { deckId: "d1", access: ACCESS, link: { url: null, expired: false, notNow: null, onPublish() {} }, open: true, onOpenChange() {} } as never) });
  leave = tab.leave;
  const only = makeT(lang)("私密"), unsure = sentence(lang, msg("step.unknown"));
  await wait(tab, "nothing is loaded", () => tab.text().includes(only));
  await breaks(/update "decks"/, async () => { await tab.pressInWindow(only); await wait(tab, "nobody is told", () => tab.text().includes(unsure)); });
  assert.equal((await row()).visibility, "private");
  denies(tab.text().replace(unsure, ""));
  await tab.pressInWindow(only);
  await wait(tab, "still unsure", () => !tab.text().includes(unsure));
  assert.equal((await db.select().from(deckPermissions)).length, 0);
});

for (const lang of LANGS) as(`${lang}, an access key: made and the answer lost, it says what to do about the one in the list`, async () => {
  const tab = await openTab("slides", {}, { lang, screen: async () => createElement(ApiTokens, { space: "org", apps: [], tokens: [], endpoint: "https://allpage.example/api/mcp" }) });
  leave = tab.leave;
  const name = makeT(lang)("令牌名称");
  await tab.does(() => (tab.field(name).props.onChange as (e: object) => void)({ target: { value: "laptop" } }));
  const form = () => { let n = tab.field(name) as { tagName: string; parentNode: unknown; props: { onSubmit?: (e: object) => void } }; while (n.tagName !== "FORM") n = n.parentNode as typeof n; return n; };
  const unsure = sentence(lang, msg("token.unknown"));
  await breaks(COMMIT, async () => { await tab.does(() => form().props.onSubmit!({ preventDefault() {} })); await wait(tab, "nobody is told", () => tab.text().includes(unsure)); });
  denies(tab.text().replace(unsure, ""));
  assert.equal((await db.select().from(apiTokens)).length, 1);
});

for (const lang of LANGS) as(`${lang}, disconnecting a connected app: DB refusal says not disconnected, lost answer says nobody knows`, async () => {
  const app = { id: "bad\0id", app: "Claude", space: "Kaiyue", createdAt: "2026-01-01", lastUsedAt: null, latest: false };
  const tab = await openTab("slides", {}, { lang, screen: async () => createElement(ApiTokens, { space: "org", apps: [app], tokens: [], endpoint: "https://allpage.example/api/mcp" }) });
  leave = tab.leave;
  const btn = makeT(lang)("断开"), unsure = sentence(lang, msg("step.unknown"));
  tab.replies.push(true);
  await tab.press(btn);
  await wait(tab, "no alert shown", () => tab.text().includes(unsure) || /没能断开|Could not disconnect/.test(tab.text()));
  assert.ok(!tab.text().includes(unsure), `DB refusal must not say unsure: ${tab.text()}`);
  assert.match(tab.text(), /没能断开|Could not disconnect/);
  await tab.leave();
  await breaks(/delete from "connections"/, async () => {
    const tab2 = await openTab("slides", {}, { lang, screen: async () => createElement(ApiTokens, { space: "org", apps: [{ ...app, id: "conn-1" }], tokens: [], endpoint: "https://allpage.example/api/mcp" }) });
    leave = tab2.leave;
    tab2.replies.push(true);
    await tab2.press(btn);
    await wait(tab2, "nobody is told", () => tab2.text().includes(unsure));
    assert.ok(tab2.text().includes(unsure));
  });
});

as("a new project: what was typed stays, and it is not said to have failed", async () => {
  await db.delete(decks);
  let root!: { all: () => { tagName: string; props: Record<string, unknown> }[] };
  const tab = await openTab("slides", {}, { screen: async () => createElement("div", { ref: (el: unknown) => { if (el) root = el as typeof root; } }, createElement(NewProjectButton, null, "New"), createElement(NewProjectDialog, { space: "org" })) });
  leave = tab.leave;
  await tab.press("New");
  const find = (tag: string) => root.all().find((n) => n.tagName === tag && (tag !== "INPUT" || n.props.required))!;
  await tab.does(() => (find("INPUT").props.onChange as (e: object) => void)({ target: { value: "Spring fair" } }));
  const unsure = sentence("en", msg("save.unknown"));
  await breaks(COMMIT, async () => { await tab.does(() => (find("FORM").props.onSubmit as (e: object) => void)({ preventDefault() {} })); await wait(tab, "nobody is told", () => tab.text().includes(unsure)); });
  denies(tab.text().replace(unsure, ""));
  assert.deepEqual([find("INPUT").props.value, (await db.select().from(decks)).length], ["Spring fair", 1]);
});

for (const lang of LANGS) as(`${lang}, deleting a project: gone and the answer lost, certainly not deleted, and no answer at all`, async () => {
  const alerts: string[] = [];
  const real = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: { confirm: () => true, alert: (a: string) => alerts.push(a) }, configurable: true, writable: true });
  const says = async (run: () => ReturnType<typeof deleteReport>) => { alerts.length = 0; await deleteProject({ t: makeT(lang), lang, question: "?", run }); return alerts; };
  try {
    const said = (m: Message) => [sentence(lang, m)];
    relay.fault = { how: "cut", on: /delete from "decks"/ };
    assert.deepEqual(await says(() => deleteReport("d1")), said(msg("project.delete")));
    relay.fault = null;
    assert.ok(await row(), "it is still there");
    assert.deepEqual(await says(async () => { throw Object.assign(new Error("x"), { digest: "42" }); }), said(msg("step.unknown")));
    relay.fault = { how: "cut", on: COMMIT };
    assert.deepEqual(await says(() => deleteReport("d1")), said(msg("step.unknown")));
    relay.fault = null;
    assert.equal((await db.select().from(decks)).length, 0);
  } finally { if (real) Object.defineProperty(globalThis, "window", real); else delete (globalThis as { window?: unknown }).window; }
});
