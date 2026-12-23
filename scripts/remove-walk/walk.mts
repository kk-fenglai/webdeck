// Temporary: removing a file and deleting a project in real browsers, and the same in the same instant against a real Postgres. For PR 65.
import { RACE_CHECKS, races, type Gate } from "./races.mts";
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { and, eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { blobs, deckMessages, decks, deckSources, deckValues, deckVersions, knowledgeFiles, members, orgs, productCards, users } from "../../apps/web/lib/db/schema";
import { translate, type Vars } from "../../apps/web/lib/i18n/core";
import { msg, sentence } from "../../apps/web/lib/i18n/errors";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000";
const VIEWS = [["desktop", "zh", 1366, 900], ["phone", "zh", 390, 844], ["phone", "en", 390, 844]] as const;
const KINDS = ["slides", "page"] as const;
type View = (typeof VIEWS)[number];
type Kind = (typeof KINDS)[number];
/** Checks for one kind of project in one view: all ten parts in Chromium, the first in the others. */
const ALL_PARTS = 71, FIRST_PART = 11;
const part = process.argv[2]; // chromium, firefox, webkit or postgres
let ran = 0, passed = 0;
const report = (name: string, what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${what}`, ok ? "" : String(more).slice(0, 900)); };
const until = async (ok: () => Promise<boolean> | boolean, ms = 12_000, every = 100) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, every)); } return false; };

/** What the person is asked and told, word for word as it was accepted. */
const WORDS = {
  zh: {
    deletes: (f: string) => `移除「${f}」？文件会永久删掉，找不回来，要用得重新上传。AI 以后不会再读到它，已经写进页面的内容会留下。`,
    keeps: (f: string) => `移除「${f}」？文件本身不会删，但这个工程的 AI 不会再读到它，已经写进页面的内容会留下。`,
    changed: "还没有移除。刚才说的情况变了，请再看一遍。",
    deleted: "文件已经永久删掉，要用得重新上传。",
    project: { slides: "删除后无法恢复，对外链接也会失效。确定删除这份幻灯片？", page: "删除后无法恢复，对外链接也会失效。确定删除这个页面？" },
    filesGo: "只在这个工程里用的上传文件也会永久删掉，知识库里的文件不会。",
  },
  en: {
    deletes: (f: string) => `Remove ${f}? The file will be deleted for good and cannot be recovered. To use it again, you would have to upload it again. The AI will not read it again. What is already written on the page stays.`,
    keeps: (f: string) => `Remove ${f}? The file itself is not deleted, but the AI will not read it again in this project. What is already written on the page stays.`,
    changed: "Not removed yet. What you were told has changed, so please read this again.",
    deleted: "The file was deleted for good. To use it again, upload it again.",
    project: { slides: "This cannot be undone and the public link stops working. Delete these slides?", page: "This can't be undone, and the public link stops working. Delete this page?" },
    filesGo: "Files uploaded only for this project are deleted for good too. Knowledge base files are not.",
  },
};

/* eslint-disable @typescript-eslint/no-explicit-any */
type Answer = (dialog: any) => Promise<void>;
const yes: Answer = (d) => d.accept(), no: Answer = (d) => d.dismiss();

/** One window of a signed-in person, who answers each question as `plan` says; one that was not planned is refused and noted. */
async function openWindow(browser: any, userId: string, [view, lang, width, height]: View) {
  const context = await browser.newContext({ viewport: { width, height } });
  const session = await encode({ token: { sub: userId }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  await context.addCookies([{ name: "authjs.session-token", value: session, url: SITE }, { name: "lang", value: lang, url: SITE }]);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const asked: string[] = [], plan: Answer[] = [], deletions: string[] = [];
  page.on("dialog", async (d: any) => {
    asked.push(d.message());
    const act = plan.shift();
    if (!act) console.log("     not planned:", d.message());
    await (act ?? no)(d).catch((e: unknown) => console.log("     the question was gone:", String(e).slice(0, 200)));
  });
  page.on("request", (r: any) => { if (r.method() === "DELETE") deletions.push(r.url()); });
  page.on("pageerror", (e: any) => console.log(`     page error (${view}-${lang}):`, String(e).slice(0, 200)));
  const t = (zh: string, vars?: Vars) => translate(lang, zh, vars);
  const button = (zh: string, vars?: Vars) => page.getByRole("button", { name: t(zh, vars), exact: true });
  const tools = page.getByRole("complementary", { name: t("工具"), exact: true });
  return {
    context, page, asked, plan, deletions, t, button, tools,
    open: async (path: string) => { const res = await page.goto(SITE + path, { waitUntil: "load" }); await page.waitForLoadState("networkidle").catch(() => {}); return res; },
    drawer: async (zh: "页面" | "工具") => {
      if (view !== "phone") return;
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      await page.locator("header").getByRole("button", { name: t(zh), exact: true }).click();
    },
    crossOf: (file: string) => button("移除「{file}」", { file }),
    chip: (file: string) => tools.locator("span").filter({ has: page.getByRole("button", { name: t("移除"), exact: true }), hasText: file }),
    text: () => page.locator("body").innerText() as Promise<string>,
    note: (file: string) => page.locator("[role=status].note").filter({ hasText: t("已移除「{file}」，AI 不会再读到它。", { file }) }),
    /** Leaves the next question open until it is answered here. */
    hold: () => {
      let dialog: any, answered = () => {};
      plan.push((d) => { dialog = d; return new Promise<void>((r) => { answered = r; }); });
      return { asked: () => until(() => !!dialog, 12_000, 20), answer: async (how: Answer) => { await how(dialog); answered(); } };
    },
    /** Holds every request `url` matches until it is let go. */
    stall: async (url: RegExp) => {
      const held: (() => void)[] = [];
      let open = false;
      await page.route(url, async (r: any) => { if (!open) await new Promise<void>((go) => { held.push(go); }); await r.continue(); });
      return { reached: () => until(() => held.length > 0), go: () => { open = true; for (const go of held) go(); } };
    },
  };
}

const keepShot = async (page: any, name: string) => {
  const data = (await page.screenshot({ type: "jpeg", quality: 40 }) as Buffer).toString("base64").match(/.{1,4000}/g)!;
  appendFileSync(process.env.SHOTS!, data.map((d, i) => `SHOT ${name} ${i} ${d}\n`).join(""));
};
/** The lines of a note that cannot be read whole, after scrolling to each as a person would. */
const cutOff = (note: any): Promise<string[]> => note.evaluate((el: any) => [...el.querySelectorAll("p")].filter((p: any) => {
  p.scrollIntoView({ block: "nearest" });
  const r = p.getBoundingClientRect(), view = p.ownerDocument.defaultView;
  // no named function in here: tsx would wrap it in a helper that the page does not have
  return p.scrollWidth > p.clientWidth || r.left < 0 || r.right > view.innerWidth
    || [[r.left + 2, r.top + 3], [r.right - 4, r.bottom - 3]].some(([x, y]) => !p.contains(p.ownerDocument.elementFromPoint(x, y)));
}).map((p: any) => p.textContent));

async function walk(engine: string, browser: any, view: View, kind: Kind) {
  const [device, lang] = view, name = `${engine}-${device}-${lang}-${kind}`, W = WORDS[lang];
  const check = (what: string, ok: boolean, more: unknown = "") => report(name, what, ok, more);
  const [user] = await db.insert(users).values({ email: `${name}@example.com`, name: "甲", lang }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: name }).returning();
  await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" });
  // the made-up model writes out each spec, so a turn about this card takes some seconds
  await db.insert(productCards).values({ orgId: org.id, model: "VB-500", name: "保温杯", approved: true, specs: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`参数${i + 1}`, { value: `${i + 1}` }])) });

  type File = { id: string; name: string };
  const file = async (fileName: string, purpose: "report" | "knowledge" = "report"): Promise<File> => {
    const key = `${org.id}/${crypto.randomUUID()}/${encodeURIComponent(fileName)}`, text = "钛杯 8642.75";
    await db.insert(blobs).values({ key, data: Buffer.from(text).toString("base64"), size: Buffer.byteLength(text) });
    const [row] = await db.insert(knowledgeFiles).values({ orgId: org.id, name: fileName, kind: "text", storageKey: key, purpose, uploadedBy: user.id, pages: [{ page: 1, text }], pageCount: 1 }).returning();
    return row;
  };
  /** A project that was written while it had these files, with a figure from the first. */
  const project = async (title: string, ...files: File[]) => {
    const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: user.id, kind, title, lang: "zh-CN", markdown: kind === "slides" ? "# 钛杯报价\n\n给乙客户\n\n---\n\n## 单价 {{v:price}}\n\n---\n\n## 交期 45 天" : "" }).returning();
    if (files.length) await db.insert(deckSources).values(files.map((f) => ({ deckId: deck.id, fileId: f.id })));
    if (kind === "page") {
      const [version] = await db.insert(deckVersions).values({ deckId: deck.id, version: 1, markdown: "", html: '<!DOCTYPE html><html lang="zh-CN"><head><title>报价</title></head><body><h1>钛杯报价</h1><p>单价 8642.75</p></body></html>', createdBy: user.id }).returning();
      await db.update(decks).set({ currentVersionId: version.id }).where(eq(decks.id, deck.id));
    } else if (files.length) await db.insert(deckValues).values({ deckId: deck.id, key: "price", data: { key: "price", label: "钛杯单价", value: 8642.75, source: { kind: "cell", fileId: files[0].id, sheet: "Sheet1", cell: "C2" }, edited: null } });
    await db.insert(deckMessages).values({ deckId: deck.id, userId: user.id, role: "user", content: "做一份报价", attachments: files.map((f) => f.id) });
    await db.insert(deckMessages).values({ deckId: deck.id, role: "assistant", content: "写好了", createdAt: new Date(Date.now() + 1000) });
    return { id: deck.id, path: `/${kind === "slides" ? "slides" : "pages"}/${deck.id}` };
  };
  const messages = async (id: string) => db.select().from(deckMessages).where(eq(deckMessages.deckId, id)).orderBy(deckMessages.createdAt);
  const attached = async (id: string, f: File) => (await db.select().from(deckSources).where(and(eq(deckSources.deckId, id), eq(deckSources.fileId, f.id)))).length === 1;
  /** "kept": the row and what is stored under it are both there. "gone": neither is. */
  const fate = async (fileName: string) => {
    const rows = (await db.select().from(knowledgeFiles).where(and(eq(knowledgeFiles.orgId, org.id), eq(knowledgeFiles.name, fileName)))).length;
    const stored = (await db.select({ key: blobs.key }).from(blobs)).filter((b) => b.key.startsWith(`${org.id}/`) && b.key.endsWith(`/${encodeURIComponent(fileName)}`)).length;
    return rows && stored ? "kept" : rows || stored ? `half (rows ${rows}, stored ${stored})` : "gone";
  };
  const fileNamed = async (fileName: string) => (await db.select().from(knowledgeFiles).where(and(eq(knowledgeFiles.orgId, org.id), eq(knowledgeFiles.name, fileName))))[0];

  const w = await openWindow(browser, user.id, view);
  const { page, asked, plan, t, tools } = w;
  const other = () => openWindow(browser, user.id, ["desktop", lang, 1366, 900]);
  const picked = (fileName: string, body: string) => ({ name: fileName, mimeType: "text/plain", buffer: Buffer.from(body) });
  const attach = (fileName: string, body = "交期 45 天") => tools.locator("input[type=file]").setInputFiles(picked(fileName, body));
  const cross = (fileName: string) => w.chip(fileName).getByRole("button", { name: t("移除"), exact: true });
  const sendButton = tools.getByRole("button", { name: t("发送"), exact: true });
  const words = tools.locator("form textarea");
  const shot = async (what: string) => {
    const wide = await page.evaluate("document.documentElement.scrollWidth - innerWidth") as number;
    check(`${what}: nothing runs off the screen`, wide <= 0, wide);
    await keepShot(page, `${name}-${what}`);
  };
  /** One part of the walk; a part that breaks off does not hide what the others show. */
  const step = async (title: string, run: () => Promise<void>) => {
    asked.length = plan.length = w.deletions.length = 0;
    await page.unrouteAll({ behavior: "ignoreErrors" });
    try { await run(); } catch (e) {
      console.log(`FAIL ${name}: ${title} broke off`, String((e as Error).stack ?? e).slice(0, 900));
      await keepShot(page, `${name}-broke-${title.replace(/\W+/g, "-")}`).catch(() => {});
    }
  };

  await step("the list", async () => {
    const f = await file("乙客户报价单-2026年12月-最终版.txt"), p = await project("报价一", f);
    await w.open(p.path);
    await w.drawer("页面");
    plan.push(no, yes);
    await w.crossOf(f.name).click();
    check("list: the question says that it is deleted for good", await until(() => asked.length === 1) && asked[0] === W.deletes(f.name), asked);
    console.log(`     asked (${name}): ${asked[0]}`);
    check("list: after a no it is still listed, and its cross works again", await until(() => w.crossOf(f.name).isEnabled()) && await w.note(f.name).count() === 0);
    check("list: and nothing has changed on the server", await attached(p.id, f) && await fate(f.name) === "kept", await fate(f.name));
    await w.open(p.path);
    await w.drawer("页面");
    check("list: after a reload it is still there", await w.crossOf(f.name).isVisible());
    await w.crossOf(f.name).click();
    check("list: after a yes it is out of the list, with one more question and no other", await until(async () => await w.crossOf(f.name).count() === 0) && asked.length === 2 && asked[1] === W.deletes(f.name), asked);
    await w.note(f.name).waitFor();
    const said = await w.note(f.name).innerText() as string;
    check("list: the note says that it was deleted for good", said.includes(W.deleted), said);
    check("list: and where what was written still stands", said.includes(t("已经写进页面的内容还在，请检查。")) && said.includes(kind === "slides" ? t("第 {pages} 页用到了它的数字：{names}", { pages: "2", names: "钛杯单价" }) : t("认不出是哪几处，请把页面从头看一遍。")), said);
    await shot("list-removed");
    const cut = await cutOff(w.note(f.name));
    check("list: every line of the note can be read", cut.length === 0, cut);
    check("list: the file is gone from the project, the table and the storage", await until(async () => await fate(f.name) === "gone") && !(await attached(p.id, f)), await fate(f.name));
    await w.open(p.path);
    await w.drawer("工具");
    check("list: after a reload it is not there", await w.crossOf(f.name).count() === 0 && !(await page.locator("aside").allInnerTexts()).join().includes(f.name));
  });

  if (engine !== "chromium") { await w.context.close(); return; }

  await step("the composer", async () => {
    const p = await project("报价二"), fileName = "丙客户价格.txt";
    await w.open(p.path);
    await w.drawer("工具");
    await attach(fileName);
    check("composer: the file arrives and could be sent", await until(() => sendButton.isEnabled()) && await fate(fileName) === "kept", await fate(fileName));
    plan.push(no, yes);
    await cross(fileName).click();
    check("composer: the question says that it is deleted for good", await until(() => asked.length === 1) && asked[0] === W.deletes(fileName), asked);
    check("composer: after a no it is still there and can be sent", await until(() => cross(fileName).isEnabled()) && await sendButton.isEnabled() && await fate(fileName) === "kept" && await attached(p.id, await fileNamed(fileName)));
    await cross(fileName).click();
    check("composer: after a yes it is gone, here and on the server", await until(async () => await w.chip(fileName).count() === 0 && await fate(fileName) === "gone") && asked.length === 2, [asked, await fate(fileName)]);
    await w.note(fileName).waitFor();
    check("composer: the note says that it was deleted for good", (await w.note(fileName).innerText()).includes(W.deleted));
    await shot("composer-removed");
    const cut = await cutOff(w.note(fileName));
    check("composer: every line of the note can be read", cut.length === 0, cut);
  });

  await step("while it uploads", async () => {
    const p = await project("报价三"), stays = "传完要用.txt", goes = "传错了.txt", before = (await messages(p.id)).length;
    await w.open(p.path);
    await w.drawer("工具");
    let upload = await w.stall(/\/api\/uploads\?t=/);
    await attach(stays);
    await upload.reached();
    plan.push(no);
    await cross(stays).click();
    check("uploading: the question comes with the click and says that it is deleted for good", asked.length === 1 && asked[0] === W.deletes(stays) && w.deletions.length === 0, asked);
    check("uploading: after a no it goes on uploading", (await w.chip(stays).innerText()).includes(t("上传中")), await w.chip(stays).innerText());
    upload.go();
    check("uploading: and arrives", await until(async () => !(await w.chip(stays).innerText()).includes(t("上传中"))) && await fate(stays) === "kept" && w.deletions.length === 0, await fate(stays));
    const stored = await fileNamed(stays);
    await words.fill("用上它");
    await sendButton.click();
    const sent = await until(async () => (await messages(p.id)).length === before + 2, 40_000);
    check("uploading: it can be sent, and goes with the message", sent && (await messages(p.id)).some((m) => m.role === "user" && m.attachments.includes(stored.id)), JSON.stringify(await messages(p.id)));
    await until(() => words.isEnabled());
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await until(async () => await tools.getByRole("button", { name: t("添加文件"), exact: true }).isEnabled());

    upload = await w.stall(/\/api\/uploads\?t=/);
    await attach(goes);
    await upload.reached();
    await words.fill("写一句");
    plan.push(yes);
    await cross(goes).click();
    check("uploading: after a yes it says that it is being removed, and nothing can be sent", await until(async () => (await w.chip(goes).innerText()).includes(t("正在移除"))) && await sendButton.isDisabled() && await cross(goes).isDisabled());
    await shot("removing");
    upload.go();
    check("uploading: once it has arrived it is gone, here and on the server", await until(async () => await w.chip(goes).count() === 0) && w.deletions.length === 1 && await until(async () => await fate(goes) === "gone"), await fate(goes));
    check("uploading: there was no second question", asked.length === 2 && asked[1] === W.deletes(goes), asked);
    check("uploading: the note says that it was deleted for good", (await w.note(goes).innerText()).includes(W.deleted));
    check("uploading: and then the message can be sent", await until(() => sendButton.isEnabled()));
  });

  await step("a file that cannot be read", async () => {
    const p = await project("报价四"), fileName = "空白.txt";
    await w.open(p.path);
    await w.drawer("工具");
    await attach(fileName, "   ");
    await until(async () => await fate(fileName) === "kept");
    const { error } = await fileNamed(fileName);
    check("unreadable: it says why", !!error && await until(async () => (await w.chip(fileName).innerText()).includes(sentence(lang, error))), await w.text());
    const before = await w.chip(fileName).innerText();
    plan.push(no, yes);
    await cross(fileName).click();
    check("unreadable: the question says that it is deleted for good", await until(() => asked.length === 1) && asked[0] === W.deletes(fileName), asked);
    check("unreadable: after a no nothing has changed", await until(() => cross(fileName).isEnabled()) && await w.chip(fileName).innerText() === before && await fate(fileName) === "kept");
    await shot("unreadable");
    await cross(fileName).click();
    check("unreadable: after a yes it is gone, here and on the server", await until(async () => await w.chip(fileName).count() === 0 && await fate(fileName) === "gone"), await fate(fileName));
  });

  await step("a file that never arrived", async () => {
    const p = await project("报价五"), fileName = "没传上.txt";
    await w.open(p.path);
    await w.drawer("工具");
    await page.route(/\/api\/uploads\?t=/, (r: any) => r.abort());
    await attach(fileName);
    check("not arrived: it says that the upload failed", await until(async () => (await w.chip(fileName).innerText().catch(() => "")).includes(sentence(lang, msg("upload.failed")))), await w.text());
    await cross(fileName).click();
    check("not arrived: it goes at once, without a question", await until(async () => await w.chip(fileName).count() === 0) && asked.length === 0 && w.deletions.length === 0, asked);
    check("not arrived: nothing is said about deleting, and nothing was kept", !(await w.text()).includes(W.deleted) && await fate(fileName) === "gone", await fate(fileName));
  });

  await step("files that stay", async () => {
    const known = await file("产品目录.txt", "knowledge"), shared = await file("共用的运费表.txt"), p = await project("报价六", known, shared), q = await project("另一个工程", shared);
    await w.open(p.path);
    await w.drawer("页面");
    for (const [f, what] of [[known, "knowledge base file"], [shared, "file of another project"]] as const) {
      asked.length = 0;
      plan.push(yes);
      await w.crossOf(f.name).click();
      check(`${what}: the question says that the file itself is not deleted`, await until(() => asked.length === 1) && asked[0] === W.keeps(f.name), asked);
      await w.note(f.name).waitFor();
      check(`${what}: the note does not speak of deleting`, !(await w.note(f.name).innerText()).includes(W.deleted));
      check(`${what}: it is out of this project and kept`, asked.length === 1 && !(await attached(p.id, f)) && await fate(f.name) === "kept", await fate(f.name));
    }
    await shot("kept");
    await w.open(q.path);
    await w.drawer("页面");
    check("file of another project: it is still listed there", await w.crossOf(shared.name).isVisible() && await attached(q.id, shared));
    await w.open("/knowledge");
    check("knowledge base file: it is still in the knowledge base", (await w.text()).includes(known.name));
  });

  await step("it changes while the question is open", async () => {
    const f = await file("两边都在用.txt"), p = await project("报价七", f), q = await project("另一个工程二", f), second = await other();
    await second.open(q.path);
    await w.open(p.path);
    await w.drawer("页面");
    const first = w.hold();
    plan.push(no);
    await w.crossOf(f.name).click();
    check("changed: at first it says that the file stays", await first.asked() && asked[0] === W.keeps(f.name), asked);
    second.plan.push(yes);
    await second.crossOf(f.name).click();
    await second.note(f.name).waitFor();
    await first.answer(yes);
    check("changed: after the yes it asks again, says so, and now says that the file is deleted", await until(() => asked.length === 2) && asked[1] === `${W.changed}\n\n${W.deletes(f.name)}`, asked);
    console.log(`     asked again (${name}): ${asked[1]?.replaceAll("\n", "⏎")}`);
    check("changed: after a no the file is still there", await until(() => w.crossOf(f.name).isEnabled()) && await attached(p.id, f) && await fate(f.name) === "kept" && await w.note(f.name).count() === 0, await fate(f.name));

    asked.length = 0;
    const again = w.hold();
    plan.push(yes);
    await w.crossOf(f.name).click();
    check("changed: asked anew it says that the file is deleted", await again.asked() && asked[0] === W.deletes(f.name), asked);
    await db.insert(deckSources).values({ deckId: q.id, fileId: f.id });
    await again.answer(yes);
    check("changed: another project has it by now, so it asks again and says that it stays", await until(() => asked.length === 2) && asked[1] === `${W.changed}\n\n${W.keeps(f.name)}`, asked);
    await w.note(f.name).waitFor();
    check("changed: then it is removed here and kept there", !(await attached(p.id, f)) && await attached(q.id, f) && await fate(f.name) === "kept" && !(await w.note(f.name).innerText()).includes(W.deleted), await fate(f.name));
    await second.context.close();
  });

  await step("from the home page", async () => {
    const fileName = "首页空白.txt";
    await w.open("/home");
    await w.button(kind === "slides" ? "幻灯片" : "自由页面").click();
    await page.getByLabel(t("要做什么"), { exact: true }).fill("做一份报价");
    await page.locator("input[type=file]").setInputFiles(picked(fileName, "   "));
    await w.button("发送").click();
    await page.waitForURL(/\/(slides|pages)\/[0-9a-f-]{36}/, { timeout: 30_000 });
    const id = page.url().match(/[0-9a-f-]{36}/)![0] as string;
    await w.drawer("工具");
    await w.chip(fileName).waitFor();
    check("home: the project was started without the file", await until(async () => (await messages(id)).length === 2, 40_000) && (await messages(id)).every((m) => m.attachments.length === 0), JSON.stringify(await messages(id)));
    await until(() => cross(fileName).isEnabled(), 20_000);
    plan.push(yes);
    await cross(fileName).click();
    check("home: the question says that it is deleted for good", await until(() => asked.length === 1) && asked[0] === W.deletes(fileName), asked);
    check("home: after a yes it is gone, here and on the server", await until(async () => await w.chip(fileName).count() === 0 && await fate(fileName) === "gone"), await fate(fileName));
    await w.open(new URL(page.url()).pathname);
    check("home: after a reload it is not among the sources", await page.locator(`[title="${fileName}"]`).count() === 0 && await w.crossOf(fileName).count() === 0);
  });

  await step("while the AI writes", async () => {
    const f = await file("正在读的.txt"), p = await project("报价九", f), before = (await messages(p.id)).length, second = await other();
    await w.open(p.path);
    await w.drawer("工具");
    const chat = await w.stall(/\/api\/(slides|pages)\/[^/]+\/chat$/);
    await words.fill("改短一点");
    await sendButton.click();
    await chat.reached();
    await w.drawer("页面");
    check("writing: the cross is off, and the reason is there", await w.crossOf(f.name).isDisabled() && (await w.text()).includes(t("AI 写完后才能移除")));
    await shot("writing");
    chat.go();
    check("writing: it is back when the AI has finished", await until(async () => (await messages(p.id)).length === before + 2, 40_000) && await until(() => w.crossOf(f.name).isEnabled(), 20_000));

    await second.open(p.path);
    const open = w.hold();
    await w.crossOf(f.name).click();
    check("writing: the question is open before the AI starts", await open.asked() && asked[0] === W.deletes(f.name), asked);
    const held = async () => (await db.select({ by: decks.lockedBy }).from(decks).where(eq(decks.id, p.id)))[0].by !== null;
    if (kind === "slides") {
      await second.tools.locator("form textarea").fill("VB-500 做一份");
      await second.tools.getByRole("button", { name: t("发送"), exact: true }).click();
    } else {
      // the made-up model writes a free page in half a second, so what a turn does first is done here by hand
      await db.update(decks).set({ lockedBy: user.id, lockedUntil: new Date(Date.now() + 60_000) }).where(eq(decks.id, p.id));
    }
    const writing = await until(held, 12_000, 20);
    await open.answer(yes);
    const refusal = sentence(lang, msg("source.busy"));
    check("writing: the yes comes while it writes, and is refused with the reason", writing && await until(async () => (await w.text()).includes(refusal)), await w.text());
    check("writing: the file is still there, without a second question", asked.length === 1 && await attached(p.id, f) && await fate(f.name) === "kept", await fate(f.name));
    await shot("refused");
    if (kind === "page") await db.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, p.id));
    else await until(async () => (await messages(p.id)).length === before + 4, 60_000);
    await second.context.close();
  });

  await step("deleting the project", async () => {
    const own = await file("只在这里.txt"), known = await file("目录二.txt", "knowledge"), shared = await file("共用二.txt");
    const p = await project("要删的工程", own, known, shared), q = await project("留下的工程", shared);
    await w.open(p.path);
    const remove = async () => { await w.button("更多").click(); await page.getByRole("menuitem", { name: t("删除"), exact: true }).click(); };
    plan.push(no, yes);
    await remove();
    check("project: the question says what becomes of the files", await until(() => asked.length === 1) && asked[0] === `${W.project[kind]}\n\n${W.filesGo}`, asked);
    console.log(`     asked (${name}): ${asked[0]?.replaceAll("\n", "⏎")}`);
    const exists = async () => (await db.select({ id: decks.id }).from(decks).where(eq(decks.id, p.id))).length === 1;
    await page.waitForTimeout(500);
    check("project: after a no it is still open, with its files", page.url().endsWith(p.path) && await exists() && await fate(own.name) === "kept");
    await w.open(p.path);
    check("project: and opens after a reload", (await page.getByRole("heading", { name: "要删的工程", exact: true }).count()) === 1);
    await remove();
    check("project: after a yes the home page opens", await page.waitForURL(/\/home(\?|$)/).then(() => true, () => false) && await page.getByLabel(t("要做什么"), { exact: true }).waitFor().then(() => true, () => false), page.url());
    await page.waitForLoadState("networkidle").catch(() => {});
    check("project: it is not listed any more, and the other one is", await until(async () => { const all = await w.text(); return !all.includes("要删的工程") && all.includes("留下的工程"); }), await w.text());
    await shot("after-deleting");
    check("project: its own file is gone with it", !(await exists()) && await until(async () => await fate(own.name) === "gone"), await fate(own.name));
    check("project: the knowledge base file and the shared one stay", await fate(known.name) === "kept" && await fate(shared.name) === "kept" && await attached(q.id, shared));
    await w.open(p.path);
    check("project: its old address says that it is not there, and shows nothing of it", (await w.text()).includes(t("找不到这个页面")) && !(await w.text()).includes("要删的工程") && !(await w.text()).includes("钛杯报价"));
  });

  await w.context.close();
}

/** The races on connections of their own, and what the database itself counted meanwhile. */
async function postgres() {
  const { Client } = web("pg");
  const connect = async () => { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); return c; };
  const [gate, watch, third] = [await connect(), await connect(), await connect()];
  const number = async (sql: string) => Number((await watch.query(sql)).rows[0].n);
  const deadlocks = () => number("select deadlocks as n from pg_stat_database where datname = current_database()");
  const before = await deadlocks();
  let most = 0;
  const g: Gate = {
    hold: async (table, id) => { await gate.query("begin"); await gate.query(`select id from ${table} where id = $1 for update`, [id]); },
    waiting: (n) => until(async () => {
      const waits = await number("select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      most = Math.max(most, waits);
      return waits >= n;
    }, 5_000, 5),
    open: async () => { await gate.query("commit"); },
  };
  await races((what, ok, more) => report("postgres", what, ok, more), g);
  console.log(`     ${(await watch.query("select version()")).rows[0].version}; ${await number("select count(*) as n from pg_stat_activity where datname = current_database() and backend_type = 'client backend'") - 3} connections of the site, at most ${most} waiting for a lock at once`);
  // a connection hands in its counts within a second or so
  await new Promise((r) => setTimeout(r, 3_000));
  const during = await deadlocks() - before;
  report("postgres", "no deadlock in all of this", during === 0, during);

  await gate.query("create table two (id int primary key)");
  await gate.query("insert into two values (1), (2)");
  for (const [c, id] of [[gate, 1], [third, 2]] as const) { await c.query("begin"); await c.query("select 1 from two where id = $1 for update", [id]); }
  const ends = await Promise.allSettled([gate.query("select 1 from two where id = 2 for update"), third.query("select 1 from two where id = 1 for update")]);
  await Promise.all([gate.query("rollback"), third.query("rollback")]);
  report("postgres", "a deadlock made on purpose is counted, so none means none", ends.filter((e) => e.status === "rejected").length === 1 && await until(async () => await deadlocks() - before === during + 1), await deadlocks() - before);
  await Promise.all([gate, watch, third].map((c) => c.end()));
}

if (part === "postgres") await postgres();
else {
  const browser = await web("playwright-core")[part].launch();
  // one view at a time in each kind, two kinds side by side
  await Promise.all(KINDS.map(async (kind) => {
    for (const view of VIEWS) await walk(part, browser, view, kind).catch((e) => console.log(`FAIL ${part} ${view.join("-")} ${kind}`, String(e?.stack ?? e).slice(0, 900)));
  }));
  await browser.close();
}
const expected = part === "postgres" ? RACE_CHECKS + 2 : VIEWS.length * KINDS.length * (part === "chromium" ? ALL_PARTS : FIRST_PART);
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
