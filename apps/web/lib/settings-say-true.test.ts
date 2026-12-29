// What the settings say is what the code does: what can be filled in counts, a value that cannot is refused beside its
// field, and each sentence about who may do what is held against the functions that decide it. On a real database, with
// the forms drawn as in test-studio.ts. No mail is sent.
import { actAs, shown } from "./test-session";
import { migrated } from "./db/test-db";
import { openTab } from "./test-studio";
import test, { before, beforeEach, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createElement as h, useEffect, useState, type ReactNode } from "react";
import { eq, ne } from "drizzle-orm";
import { FormCheck, FormInput, FormSelect, SaveButton, SaveForm } from "@/components/save-form";
import { AppTopbar } from "@/components/shell/app-topbar";
import { LangSwitch } from "@/components/i18n";
import { db } from "./db";
import { decks, deckVersions, departments, members, notifications, orgs, publications, spaceSettings, users, visitors, visits } from "./db/schema";
import type { Edits, FormSaved } from "./form-edits";
import { brandFields } from "./form-fields";
import { makeT, type Lang } from "./i18n/core";
import { sentence } from "./i18n/errors";
import { can, DEFAULT_DOC_DEFAULTS, DEFAULT_SPACE_SETTINGS, pathsTo, type Facts } from "./slides/permissions-core";
import { LEVELS, levelSays } from "./slides/sharing";

process.env.RESEND_API_KEY = "fake";
delete process.env.RESEND_BASE_URL;

let settings: typeof import("../app/(admin)/settings/actions"), account: typeof import("../app/(admin)/settings/account/actions");
let watermarkFor: typeof import("./slides/watermark").watermarkFor;
const pages: Record<string, () => Promise<ReactNode>> = {};
/** What a company saved before the four settings were taken out. */
const OLD = {
  brand: { companyName: "Kaiyue Ltd", website: "https://kaiyue.example", primary: "#112233" },
  settings: { repeatNotifyMinutes: 60, defaultLang: "de", docDefaults: { externalShare: true, addCollaborators: "edit", internalOnly: false, download: "download", watermark: false } },
};
before(async () => {
  await migrated();
  [settings, account, { watermarkFor }] = await Promise.all([import("../app/(admin)/settings/actions"), import("../app/(admin)/settings/account/actions"), import("./slides/watermark")]);
  const [company, me, dep] = await Promise.all([import("../app/(admin)/settings/page"), import("../app/(admin)/settings/account/page"), import("../app/(admin)/settings/departments/page")]);
  pages.company = () => company.default({ searchParams: Promise.resolve({}) });
  pages.account = () => me.default({ searchParams: Promise.resolve({}) });
  pages.departments = () => dep.default();
  await db.insert(users).values([{ id: "a", email: "a@example.com", name: "Ann" }, { id: "new", email: "new@example.com" }]);
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values({ orgId: "org", userId: "a", role: "admin", title: "Export Manager" });
  await db.insert(departments).values({ id: "sales", orgId: "org", name: "Sales" });
});
beforeEach(async () => { await db.update(orgs).set({ name: "Kaiyue", ...OLD } as never).where(eq(orgs.id, "org")); });

const org = async () => (await db.select().from(orgs).where(eq(orgs.id, "org")))[0];
const as = async <T,>(run: () => Promise<T>, lang: Lang = "zh") => (await actAs("a", run, { cookies: { lang } })).value!;
const refusal = (r: FormSaved, lang: Lang = "zh") => (r.ok ? null : [r.field, sentence(lang, r.error)]);
const brand = async (changes: Record<string, string>) => {
  const was = brandFields(await org());
  return as(() => settings.updateBrand("org", Object.fromEntries(Object.entries(changes).map(([k, now]) => [k, { was: was[k] ?? "", now }]))));
};

test("what nothing reads is not asked for any more", async () => {
  const says = Object.fromEntries(await Promise.all(Object.entries(pages).map(async ([name, page]) => [name, await as(async () => shown(await page()))]))) as Record<string, string[]>;
  assert.ok(says.company.includes("主色") && says.account.includes("名字") && says.departments.includes("谁能添加协作者"));
  assert.ok(says.company.includes("同一设备在此时间内再次打开不重复提醒。填 0 就每次都提醒。"));
  for (const gone of ["网站", "默认语言", "职位（英文）", "协作者只能是公司内部成员"])
    for (const [page, texts] of Object.entries(says)) assert.ok(!texts.some((s) => s.includes(gone)), `${page}: ${gone}`);
});

test("what was stored for them stays when something else is saved", async () => {
  assert.ok((await brand({ primary: "#445566", repeatNotifyMinutes: "30" })).ok);
  assert.ok((await as(() => settings.saveDocDefaults("org", { watermark: { was: "", now: "on" } }))).ok);
  assert.ok((await as(() => account.updateProfile("org", { name: { was: "Ann", now: "Anna" } }))).ok);
  const now = await org();
  assert.deepEqual(now.brand, { ...OLD.brand, primary: "#445566" });
  assert.deepEqual(now.settings, { ...OLD.settings, repeatNotifyMinutes: 30, docDefaults: { ...OLD.settings.docDefaults, watermark: true } });
  assert.equal((await db.select().from(members).where(eq(members.userId, "a")))[0].title, "Export Manager");
  assert.equal((await db.select().from(users).where(eq(users.id, "a")))[0].name, "Anna");
});

test("a page from before that still sends them gets an answer in its form, and nothing is changed", async () => {
  const before = await org(), edit = (was: string, now: string) => ({ was, now });
  for (const save of [
    () => settings.updateBrand("org", { website: edit("https://kaiyue.example", "https://new.example"), companyName: edit("Kaiyue Ltd", "New") }),
    () => settings.updateBrand("org", { defaultLang: edit("de", "fr") }),
    () => settings.saveDocDefaults("org", { internalOnly: edit("", "on"), watermark: edit("", "on") }),
    () => account.updateProfile("org", { title: edit("Export Manager", "CEO") }),
  ]) assert.equal((await as(save)).ok, false);
  assert.deepEqual(await org(), before);
  assert.equal((await db.select().from(members).where(eq(members.userId, "a")))[0].title, "Export Manager");
});

test("a new space is made without a default language", async () => {
  await (await import("./workspace")).createWorkspace("new", "", { kind: "company", name: "Fresh", publicName: "" });
  const [made] = await db.select().from(orgs).where(eq(orgs.name, "Fresh"));
  assert.deepEqual(made.settings, { repeatNotifyMinutes: 60, defaultTheme: "vault" });
});

test("a company without a name is not saved, and neither is the rest of the form", async () => {
  const before = await org();
  for (const name of ["", "   "]) {
    const r = await brand({ name, primary: "#445566" });
    assert.deepEqual([refusal(r), refusal(r, "en")], [["name", "请填写公司名称"], ["name", "Enter the company name"]]);
  }
  assert.deepEqual(await org(), before);
  assert.ok((await brand({ companyName: "" })).ok, "the public name may be empty");
  assert.equal((await org()).brand.companyName, "");
});

test("the minutes: 0 and more are kept as typed, anything else is refused", async () => {
  for (const [typed, kept] of [["0", 0], ["90", 90], [" 15 ", 15], ["1.5", 1.5], ["0", 0]] as const) {
    const r = await brand({ repeatNotifyMinutes: typed });
    assert.ok(r.ok && r.fields.repeatNotifyMinutes === String(kept), typed);
    assert.equal((await org()).settings.repeatNotifyMinutes, kept);
  }
  const before = await org();
  for (const typed of ["", "  ", "-1", "abc", "10 分钟", "1e3", "Infinity", "NaN"]) {
    const r = await brand({ repeatNotifyMinutes: typed, primary: "#445566" });
    assert.deepEqual([refusal(r), refusal(r, "en")], [["repeatNotifyMinutes", "请填写分钟数，0 或更大"], ["repeatNotifyMinutes", "Enter a number of minutes, 0 or more"]], typed);
  }
  assert.deepEqual(await org(), before);
});

/** Opens the link again this often after the company has asked for `minutes`, and counts the mails about it. */
async function mailsAbout(t: TestContext, minutes: string, times: number) {
  const { notifyVisit } = await import("./notify");
  if (!(await db.select().from(decks)).length) {
    await db.insert(decks).values({ id: "deck", orgId: "org", ownerId: "a", title: "Offer" });
    await db.insert(deckVersions).values({ id: "ver", deckId: "deck", version: 1, markdown: "", html: "" });
    await db.insert(publications).values({ id: "pub", deckId: "deck", orgId: "org", slug: "s", versionId: "ver", version: 1 });
    await db.insert(visitors).values({ id: "vr", publicationId: "pub", vid: "device" });
  }
  let mails = 0;
  const post = t.mock.method(globalThis, "fetch", async () => { mails++; return Response.json({ id: "1" }); });
  const saved = (await brand({ repeatNotifyMinutes: minutes })).ok;
  await db.delete(notifications);
  for (let i = 0; i < times; i++) {
    const [{ id }] = await db.insert(visits).values({ id: crypto.randomUUID(), visitorId: "vr", publicationId: "pub" }).returning();
    await as(() => notifyVisit({ publicationId: "pub", visitId: id, visitorId: "vr", kind: "repeat_open" }));
  }
  post.mock.restore();
  return { saved, mails };
}

test("alerts go out whatever is typed as the minutes: more than a year is not saved", async (t) => {
  for (const [typed, saved] of [["525600", true], ["525601", false], ["9999999999", false], ["9".repeat(400), false]] as const)
    assert.deepEqual(await mailsAbout(t, typed, 2), { saved, mails: 1 }, typed.slice(0, 12));
  const r = await brand({ repeatNotifyMinutes: "525601" });
  assert.deepEqual([refusal(r), refusal(r, "en")], [["repeatNotifyMinutes", "最多 525600 分钟（一年）"], ["repeatNotifyMinutes", "At most 525600 minutes (one year)"]]);
});

test("0 minutes: every opening is told, up to the hourly limit; 60 minutes: the next ones are not", async (t) => {
  assert.deepEqual(await mailsAbout(t, "0", 3), { saved: true, mails: 3 });
  assert.deepEqual(await mailsAbout(t, "60", 3), { saved: true, mails: 1 });
  assert.deepEqual(await mailsAbout(t, "0", 62), { saved: true, mails: 60 });
});

/** A screen with a field of its own, by which a test finds everything else on it. */
const screenOf = async (node: ReactNode, lang: Lang = "zh") => {
  const tab = await openTab("slides", {}, { lang, screen: async () => h("div", null, h("input", { "aria-label": "here", readOnly: true }), node) });
  const all = () => { let top = tab.field("here"); while (top.parentNode) top = top.parentNode; return top.all(); };
  return { ...tab, all };
};

test("the form says why beside the field, and keeps everything that was typed", async () => {
  const save = (edits: Edits) => settings.updateBrand("org", edits);
  const input = (name: string) => h("div", { id: `at-${name}` }, h(FormInput, { name, "aria-label": name }));
  const form = await screenOf(h(SaveForm, { fields: brandFields(await org()), labels: {}, save, children: [input("name"), input("companyName"), input("repeatNotifyMinutes"), h(SaveButton, { children: "保存" })].map((c, key) => h("div", { key }, c)) }));
  const type = (name: string, value: string) => form.does(() => form.field(name).props.onChange!({ target: { value } }));
  const saving = () => form.all().find((n) => n.tagName === "BUTTON")!.props["aria-busy"];
  const send = () => as(async () => {
    await form.does(() => form.all().find((n) => n.tagName === "FORM")!.props.onSubmit!({ preventDefault() {} }));
    while (saving()) await form.does(() => {});
  });
  const alerts = () => form.all().filter((n) => n.props.role === "alert").map((n) => [n.parentNode!.props.id, n.textContent]);
  await type("name", "");
  await type("companyName", "Kaiyue GmbH");
  await type("repeatNotifyMinutes", "abc");
  await send();
  assert.deepEqual(alerts(), [["at-name", "请填写公司名称"]]);
  assert.deepEqual(["name", "companyName", "repeatNotifyMinutes"].map((n) => form.field(n).props.value), ["", "Kaiyue GmbH", "abc"]);
  await type("name", "Kaiyue Trading");
  await send();
  assert.deepEqual(alerts(), [["at-repeatNotifyMinutes", "请填写分钟数，0 或更大"]]);
  await type("repeatNotifyMinutes", "0");
  await send();
  assert.deepEqual(alerts(), []);
  assert.match(form.text(), /已保存。/);
  const now = await org();
  assert.deepEqual([now.name, now.brand.companyName, now.settings.repeatNotifyMinutes], ["Kaiyue Trading", "Kaiyue GmbH", 0]);
});

const WHY = "请填写公司名称";
/** A form with these inputs, which can come and go, a select and a tick box; its save was refused because of `field`. */
const refusedFor = async (field: string, names: string[]) => {
  let show!: (names: string[]) => void;
  const Inputs = () => { const [now, set] = useState(names); useEffect(() => { show = set; }, []); return now.map((name, i) => h("div", { key: i, id: `at-${name}-${i}` }, h(FormInput, { name, "aria-label": name }))); };
  const save = async (): Promise<FormSaved> => ({ ok: false, error: { code: "company.unnamed" }, field });
  const form = await screenOf(h(SaveForm, { fields: { other: "", name: "", level: "view", tick: "" }, labels: {}, save, children: [h(Inputs, { key: 1 }), h(FormSelect, { key: 2, name: "level" }), h(FormCheck, { key: 3, name: "tick" })] }));
  await form.does(() => form.field("other").props.onChange!({ target: { value: "typed" } }));
  await form.does(() => form.all().find((n) => n.tagName === "FORM")!.props.onSubmit!({ preventDefault() {} }));
  const said = () => form.all().filter((n) => n.props.role === "alert").map((n) => [n.parentNode!.props.id ?? n.parentNode!.tagName, n.textContent]);
  return { form, said, typed: () => form.field("other").props.value, show: (now: string[]) => form.does(() => show(now)) };
};

test("a save refused for a field that is not on the page says why below the form", async () => {
  const { said, typed } = await refusedFor("name", ["other"]);
  assert.deepEqual([said(), typed()], [[["FORM", WHY]], "typed"]);
});

test("a save refused for a select or a tick box says why below the form", async () => {
  for (const field of ["level", "tick"]) {
    const { said, typed } = await refusedFor(field, ["other"]);
    assert.deepEqual([said(), typed()], [[["FORM", WHY]], "typed"], field);
  }
});

test("a save refused for a field on the page says why beside it only, and below the form once the field is gone", async () => {
  const { form, said, typed, show } = await refusedFor("name", ["other", "name", "name"]);
  assert.deepEqual(said(), [["at-name-1", WHY], ["at-name-2", WHY]]);
  await show(["other", "name"]);
  assert.deepEqual(said(), [["at-name-1", WHY]]);
  assert.equal(form.field("name").props["aria-describedby"], form.all().find((n) => n.props.role === "alert")!.props.id ?? "no id");
  await show(["other"]);
  assert.deepEqual([said(), typed()], [[["FORM", WHY]], "typed"]);
  await show(["other", "name"]);
  assert.deepEqual(said(), [["at-name-1", WHY]]);
});

test("the publish window calls the setting what the settings call it", async () => {
  const { PublishPanel } = await import("../app/(studio)/slides/[id]/publish-panel");
  const [deck] = await db.select().from(decks).where(eq(decks.id, "deck"));
  for (const lang of ["zh", "en"] as const) {
    const panel = await as(async () => shown(await PublishPanel({ deck, pub: null, outdated: false, placeholders: { total: 0, pages: [] }, published: undefined, canManage: true, actions: { publish: async () => ({}) as never, save: async () => ({}) as never, revoke: async () => {} } })), lang);
    const company = await as(async () => shown(await pages.company()), lang);
    const [, name] = panel.join("\n").match(lang === "zh" ? /「设置 → (.*?)」合并/ : /Settings → (.*?)”/)!;
    assert.ok(company.includes(name), name);
  }
});

const BOOLS = [true, false];
const CONTEXTS = BOOLS.flatMap((externalShare) => (["download", "edit"] as const).flatMap((download) => BOOLS.flatMap((allowExternalShare) => BOOLS.map((allowDownload) => (
  { docDefaults: { ...DEFAULT_DOC_DEFAULTS, externalShare, download }, space: { ...DEFAULT_SPACE_SETTINGS, allowExternalShare, allowDownload } })))));

test("the sentence under a level says what that level may do, whatever the company and the department have set", () => {
  const SAYS = {
    "能看，不能改。": { edit: false, manage: false, download: false, shareExternal: false },
    "能看，也能复制、下载、打印。": { edit: false, manage: false, download: true, shareExternal: false },
    "能看，不能改。现在的设置不允许这一级下载。": { edit: false, manage: false, download: false, shareExternal: false },
    "能改内容，也能复制、下载、打印。": { edit: true, manage: false, download: true, shareExternal: false },
    "能改内容，不能下载。": { edit: true, manage: false, download: false, shareExternal: false },
    "能改内容和权限，也能对外分享。": { edit: true, manage: true, download: true, shareExternal: true },
    "能改内容和权限。": { edit: true, manage: true, download: true, shareExternal: false },
  };
  const used = new Set<string>();
  for (const ctx of [...CONTEXTS, { docDefaults: DEFAULT_DOC_DEFAULTS, space: null }]) for (const level of LEVELS) {
    const said = levelSays(level, ctx);
    used.add(said);
    assert.deepEqual(Object.fromEntries((["edit", "manage", "download", "shareExternal"] as const).map((a) => [a, can(level, a, ctx)])), SAYS[said as keyof typeof SAYS], `${level}: ${said}`);
    assert.equal(said.includes("现在的设置不允许"), level === "download" && !can(level, "download", ctx));
    assert.notEqual(makeT("en")(said), said);
  }
  assert.deepEqual([...used].sort(), Object.keys(SAYS).sort());
});

test("whose settings count: each sentence on the departments page is what the code does", async () => {
  await db.insert(departments).values([{ id: "export", orgId: "org", name: "Export" }, { id: "service", orgId: "org", name: "Service" }]);
  const says = async (lang: Lang) => as(async () => shown(await pages.departments()), lang);
  const zh = await says("zh"), en = (await says("en")).join("\n");
  for (const s of ["部门负责人可以管理可见范围是「继承部门空间」的汇报。", "对外分享：公司和部门都允许才行。", "下载：部门不允许时，只有可管理的人能下载；允许时，按公司的设置。", "水印：公司或部门有一处打开就显示。"]) assert.ok(zh.includes(s), s);
  assert.equal(zh.filter((s) => s.startsWith("对外分享：")).length, 1, "said once, however many departments there are");
  assert.ok(en.includes("“Department space”"));
  assert.doesNotMatch(zh.join("\n"), /只能更严格/);

  const lead = (visibility: Facts["deck"]["visibility"], departmentId: string) => pathsTo({ user: { id: "lead", orgRole: "rep", departments: [{ id: "sales", role: "lead" }] }, deck: { ownerId: "x", departmentId, visibility }, grants: [], space: null }).some((p) => p.level === "manage");
  assert.deepEqual([lead("inherit", "sales"), lead("private", "sales"), lead("org", "sales"), lead("inherit", "other")], [true, false, false, false]);
  for (const ctx of CONTEXTS) {
    const { docDefaults: company, space: department } = ctx;
    assert.equal(LEVELS.some((l) => can(l, "shareExternal", ctx)), company.externalShare && department.allowExternalShare);
    assert.deepEqual(LEVELS.filter((l) => can(l, "download", ctx)), !department.allowDownload ? ["manage"] : company.download === "edit" ? ["manage", "edit"] : ["manage", "edit", "download"]);
  }
  for (const company of BOOLS) for (const department of BOOLS) {
    const mark = await as(() => watermarkFor({ name: "Ann", email: "a@example.com" }, { docDefaults: { ...DEFAULT_DOC_DEFAULTS, watermark: company }, space: { ...DEFAULT_SPACE_SETTINGS, watermark: department } }));
    assert.equal(mark !== null, company || department);
  }
});

test("a department's form explains the level as the form stands, also before it is saved", async () => {
  await db.delete(departments).where(ne(departments.id, "sales"));
  await db.insert(spaceSettings).values({ departmentId: "sales", ...DEFAULT_SPACE_SETTINGS, defaultMemberLevel: "download" });
  const page = await screenOf(await as(() => pages.departments()));
  const field = (name: string) => page.all().find((n) => n.props.name === name)!;
  const says = () => page.all().filter((n) => n.tagName === "P" && /^能(看|改)/.test(n.textContent)).map((n) => n.textContent);
  assert.deepEqual(says(), ["能看，也能复制、下载、打印。"]);
  await page.does(() => field("allowDownload").props.onChange!({ target: { checked: false } }));
  assert.deepEqual(says(), ["能看，不能改。现在的设置不允许这一级下载。"]);
  await page.does(() => field("defaultMemberLevel").props.onChange!({ target: { value: "manage" } }));
  assert.deepEqual(says(), ["能改内容和权限，也能对外分享。"]);
  await page.does(() => field("allowExternalShare").props.onChange!({ target: { checked: false } }));
  assert.deepEqual(says(), ["能改内容和权限。"]);
  await page.leave();
  assert.ok((await as(() => settings.saveDocDefaults("org", { download: { was: "download", now: "edit" } }))).ok);
  const company = await screenOf(await as(() => pages.departments()));
  assert.match(company.text(), /能看，不能改。现在的设置不允许这一级下载。/);
});

test("the share window explains the level that is chosen, and only that one", async () => {
  const tab = await openTab("slides", { markdown: "# One" }, { lang: "zh" });
  await tab.press("分享");
  const root = () => { let top = tab.field("搜索人、部门或角色"); while (top.parentNode) top = top.parentNode; return top.all(); };
  const says = () => root().filter((n) => n.tagName === "P" && /^能(看|改)/.test(n.textContent)).map((n) => n.textContent);
  assert.deepEqual(says(), ["能看，不能改。"]);
  await tab.does(() => root().find((n) => n.tagName === "SELECT" && n.props["aria-label"] === "等级")!.props.onChange!({ target: { value: "edit" } }));
  assert.deepEqual(says(), ["能改内容，也能复制、下载、打印。"]);
});

test("switching the language in the workbench is kept with the account too, and never waits for it", async () => {
  const saved = async () => (await db.select({ lang: users.lang }).from(users).where(eq(users.id, "a")))[0].lang;
  /** The switch does not wait for the account, so this does: until it is `told`, or for half a second. */
  const switched = async (node: ReactNode, to: string, told: () => Promise<boolean> | boolean) => { const tab = await screenOf(node, "en"); await as(async () => { await tab.press(to); for (let i = 0; i < 50 && !(await told()); i++) await new Promise((r) => setTimeout(r, 10)); }); return { cookie: document.cookie, reads: tab.reads(), text: tab.text() }; };
  await db.update(users).set({ lang: null }).where(eq(users.id, "a"));
  const elsewhere = await switched(h(LangSwitch), "中文", async () => (await saved()) !== null);
  assert.match(elsewhere.cookie, /^lang=zh/);
  assert.equal(await saved(), null, "the home page, the guides and the sign-in page keep it on this device");
  assert.match((await switched(h(AppTopbar), "中文", async () => (await saved()) === "zh")).cookie, /^lang=zh/);
  assert.equal(await saved(), "zh");
  const broken = mock.method(db, "update", () => { throw new Error("the database is away"); });
  try {
    const now = await switched(h(AppTopbar), "中文", () => broken.mock.callCount() > 0);
    assert.match(now.cookie, /^lang=zh/);
    assert.equal(now.reads, 1);
    assert.equal(broken.mock.callCount(), 1);
  } finally { broken.mock.restore(); }
});

test("the account's language is for a browser that has not chosen one; a choice made there stays", async () => {
  const { getLang } = await import("./i18n/server");
  await db.update(users).set({ lang: "zh" }).where(eq(users.id, "a"));
  const on = async (cookies: Record<string, string>) => (await actAs("a", () => getLang(), { cookies, headers: { "accept-language": "en-GB" } })).value;
  assert.deepEqual([await on({}), await on({ lang: "en" })], ["zh", "en"]);
});
