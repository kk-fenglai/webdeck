// Temporary: the 22 steps of studio-state-report.md in real browsers, judged by the script. Usage: walk.mts chromium|firefox|webkit|dry.
// "dry" has no browser and no server: it runs through every step with stand-ins, to see that the script and its counts hold.
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { splitSlides } from "@webdeck/deck";
import { db } from "../../apps/web/lib/db/index";
import { deckMessages, decks, deckSources, deckVersions, departments, knowledgeFiles, members, orgs, publications, users } from "../../apps/web/lib/db/schema";
import { translate, type Vars } from "../../apps/web/lib/i18n/core";
import { errorQuery, msg, sentence } from "../../apps/web/lib/i18n/errors";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000";
const VIEWS = [["desktop", "zh", 1366, 900], ["phone", "zh", 390, 844], ["phone", "en", 390, 844]] as const;
const KINDS = ["slides", "page"] as const;
type View = (typeof VIEWS)[number];
type Kind = (typeof KINDS)[number];
/** The steps walked in Firefox and WebKit; Chromium walks all of them. */
const MAIN = [1, 2, 5, 6, 10, 11, 13, 14, 20, 21];
/** How many checks the three views and two kinds make together, so that a step that was skipped is seen. */
const EXPECTED: Record<string, number> = { chromium: 330, firefox: 201, webkit: 201 };
const counted = { chromium: 0, others: 0 };
const part = process.argv[2], DRY = part === "dry";

let ran = 0, passed = 0, broke = 0;
const report = (name: string, what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${what}`, ok ? "" : JSON.stringify(more).slice(0, 700)); };
const until = async (ok: () => Promise<boolean> | boolean, ms = 15_000, every = 100) => { for (const end = Date.now() + (DRY ? 0 : ms); ;) { if (await ok()) return true; if (Date.now() >= end) return false; await new Promise((r) => setTimeout(r, every)); } };

/** What the person is told, word for word as it was accepted. */
const WORDS = {
  zh: {
    there: (names: string) => `这些文件已经传好，在素材里，不用重新添加：${names}`,
    coming: (names: string) => `上次离开或刷新时，这些文件还没传完。请看看素材里有没有，没有就重新添加：${names}`,
    ask: (title: string) => `这条要求当时是改第 2 页的，之后页面可能变过。现在的第 2 页是「${title}」。就改这一页吗？`,
    untitled: "这条要求当时是改第 2 页的，之后页面可能变过。现在的第 2 页没有标题。就改这一页吗？",
    none: "现在没有第 2 页了，所以没有重试。这条要求已经放进输入框，请选好要改的页再发送。",
    empty: "还没有内容。",
  },
  en: {
    there: (names: string) => `These files are already uploaded and in the sources. No need to add them again: ${names}`,
    coming: (names: string) => `These files were still uploading when you left or reloaded the page. Check the sources and add any that are missing: ${names}`,
    ask: (title: string) => `This request was about slide 2, but the slides may have changed since. Slide 2 is now “${title}”. Change this slide?`,
    untitled: "This request was about slide 2, but the slides may have changed since. Slide 2 now has no title. Change this slide?",
    none: "There is no slide 2 any more, so the request was not sent again. It is back in the box: pick the slide to change, then send it.",
    empty: "Nothing here yet.",
  },
};

/* eslint-disable @typescript-eslint/no-explicit-any */
const keepShot = async (page: any, name: string) => {
  if (DRY) return;
  const data = (await page.screenshot({ type: "jpeg", quality: 40 }) as Buffer).toString("base64").match(/.{1,4000}/g)!;
  appendFileSync(process.env.SHOTS!, data.map((d, i) => `SHOT ${name} ${i} ${d}\n`).join(""));
};

async function walk(engine: string, browser: any, view: View, kind: Kind) {
  const [device, lang, width, height] = view, name = `${engine}-${device}-${lang}-${kind}`, W = WORDS[lang], slides = kind === "slides";
  let mine = 0;
  const check = (what: string, ok: boolean, more: unknown = "") => { mine++; report(name, what, ok, more); };
  const t = (zh: string, vars?: Vars) => translate(lang, zh, vars);

  const [me, colleague] = await db.insert(users).values([{ email: `${name}@example.com`, name: "甲", lang }, { email: `${name}-2@example.com`, name: "乙", lang }]).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: name }).returning();
  await db.insert(members).values([me, colleague].map((u) => ({ orgId: org.id, userId: u.id, role: "admin" as const })));
  const [department] = await db.insert(departments).values({ orgId: org.id, name: "销售" }).returning();

  const md = (...parts: string[]) => `${parts.join("\n\n---\n\n")}\n`;
  const THREE = ["# 封面", "## 价格\n\n单价 8642.75", "## 交期\n\n45 天"];
  const HTML = '<!DOCTYPE html><html lang="zh-CN"><head><title>报价</title></head><body><h1>钛杯报价</h1><p>单价 8642.75</p></body></html>';
  const fill = async (id: string, content: string) => {
    if (slides) { await db.update(decks).set({ markdown: content, updatedAt: new Date() }).where(eq(decks.id, id)); return; }
    const [version] = await db.insert(deckVersions).values({ deckId: id, version: 1, markdown: "", html: HTML, createdBy: me.id }).returning();
    await db.update(decks).set({ currentVersionId: version.id, updatedAt: new Date() }).where(eq(decks.id, id));
  };
  const project = async (title: string, content = md(...THREE)) => {
    const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: me.id, kind, title, lang: "zh-CN", markdown: "", departmentId: slides ? department.id : null }).returning();
    if (content) await fill(deck.id, content);
    return { id: deck.id, path: `/${slides ? "slides" : "pages"}/${deck.id}` };
  };
  const markdown = async (id: string) => (await db.select({ markdown: decks.markdown }).from(decks).where(eq(decks.id, id)))[0].markdown;
  const said = async (id: string) => (await db.select().from(deckMessages).where(eq(deckMessages.deckId, id))).filter((m) => m.role === "user");
  const sources = async (id: string) => (await db.select({ name: knowledgeFiles.name }).from(deckSources).innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, id))).map((f) => f.name);

  const context = await browser.newContext({ viewport: { width, height } });
  const signIn = async (userId: string) => {
    const session = await encode({ token: { sub: userId }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
    await context.addCookies([{ name: "authjs.session-token", value: session, url: SITE }, { name: "lang", value: lang, url: SITE }]);
  };
  await signIn(me.id);

  /** A tab, and what a person does in it. Questions are answered as `plan` says; one that was not planned is refused. */
  const openTab = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const asked: string[] = [], plan: boolean[] = [], sent: { message: string; slideIndex?: number | null }[] = [];
    page.on("dialog", async (d: any) => { asked.push(d.message()); await (plan.shift() ? d.accept() : d.dismiss()).catch(() => {}); });
    page.on("request", (r: any) => { if (r.method() === "POST" && r.url().endsWith("/chat")) sent.push(r.postDataJSON()); });
    /** What this tab asked the server about the project, and how that went, with the time since the tab opened. */
    const net: string[] = [], opened = Date.now();
    const heard = (what: string) => (r: any) => { const url = String(r.url()); if (/\/lock$|_rsc=|\/chat$/.test(url)) net.push(`${Date.now() - opened} ${what} ${url.replace(SITE, "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, "ID").slice(0, 40)}`); };
    page.on("request", heard("asks")); page.on("response", heard("hears")); page.on("requestfailed", heard("loses"));
    page.on("pageerror", (e: any) => console.log(`     page error (${name}):`, String(e).slice(0, 300)));
    const settled = () => page.waitForLoadState("networkidle").catch(() => {});
    const side = (zh: "页面" | "工具") => page.locator(`aside[aria-label="${t(zh)}"]`);
    const tools = side("工具"), box = tools.locator("form textarea"), send = tools.locator("form button[type=submit]");
    /** On a phone the side panes are drawers over the page. */
    const show = async (zh: "页面" | "工具" | null) => {
      if (device !== "phone") return;
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      if (zh) await page.locator("header").getByRole("button", { name: t(zh), exact: true }).click();
    };
    const dialog = page.locator("dialog[open]");
    const tab = {
      page, asked, plan, sent, net, opened, tools, box, send, dialog, show, settled,
      open: async (path: string) => { await page.goto(SITE + path, { waitUntil: "load" }); await settled(); },
      /** Firefox gives up a reload that another load of the same page overtakes; the page that comes is a new one all the same. */
      reload: async () => {
        await page.evaluate("window.walkOld = 1");
        await page.reload({ waitUntil: "load" }).catch(async (e: unknown) => {
          if (!String(e).includes("NS_BINDING_ABORTED")) throw e;
          console.log(`     ${name}: the reload was overtaken`);
          if (!await until(() => page.evaluate("window.walkOld === undefined").catch(() => false))) throw e;
          await page.waitForLoadState("load");
        });
        await settled();
      },
      /** Typing begins once React answers for the box. How long that took is told when a person could have been faster. */
      type: async (words: string) => {
        await show("工具");
        const from = Date.now();
        await until(() => box.evaluate((el: any) => Object.keys(el).some((k) => k.startsWith("__reactProps$"))));
        if (Date.now() - from > 100) console.log(`     ${name}: the box answered only after another ${Date.now() - from} ms`);
        await box.fill(words);
      },
      submit: async () => { await until(() => send.isEnabled()); await send.click(); },
      /** Until the box says this; the words come back in the render after the page has loaded. */
      says: (words: string) => until(async () => await box.inputValue() === words),
      stays: async (words: string) => { await page.waitForTimeout(800); return await box.inputValue() === words; },
      panel: async (zh: string) => { await show("工具"); await tools.getByRole("group", { name: t("工具"), exact: true }).getByRole("button", { name: t(zh), exact: true }).click(); },
      pick: async (n: number) => { await show("页面"); await side("页面").locator("nav button").nth(n - 1).click(); },
      retry: async () => { await show(null); await page.locator("main").getByRole("button", { name: t("重试"), exact: true }).click(); },
      publish: page.locator("header button.btn-primary"),
      more: async (zh: string) => { await show(null); await page.locator("header").getByRole("button", { name: t("更多"), exact: true }).click(); await page.getByRole("menuitem", { name: t(zh), exact: true }).click(); },
      title: async () => (await dialog.count() ? await dialog.locator("h2").first().innerText() as string : null),
      close: async () => { await dialog.getByRole("button", { name: t("关闭"), exact: true }).first().click(); await until(async () => await dialog.count() === 0); },
      /** Whether no window comes up, also a little later. */
      quiet: async () => { await page.waitForTimeout(800); return await dialog.count() === 0; },
      query: () => new URL(page.url()).search,
      text: () => page.locator("body").innerText() as Promise<string>,
      note: tools.locator("[role=status].note"),
      fail: () => page.route(/\/chat$/, (r: any) => r.abort()),
      unroute: () => page.unrouteAll({ behavior: "ignoreErrors" }),
    };
    return tab;
  };
  type Tab = Awaited<ReturnType<typeof openTab>>;
  let w: Tab = await openTab();
  const shot = async (what: string) => {
    const wide = await w.page.evaluate("document.documentElement.scrollWidth - innerWidth") as number;
    check(`${what}: nothing runs off the screen`, wide <= 0, wide);
    await keepShot(w.page, `${name}-${what}`);
  };

  /** One step of the report, in a tab of its own; one that breaks off does not hide what the others show. */
  const step = async (n: number, title: string, run: () => Promise<void>) => {
    if (!DRY && engine !== "chromium" && !MAIN.includes(n)) return;
    const from = mine;
    w = await openTab();
    try { await run(); } catch (e) {
      broke++;
      console.log(`FAIL ${name}: step ${n}, ${title}, broke off`, String((e as Error).stack ?? e).slice(0, 900));
      await keepShot(w.page, `${name}-broke-${n}`).catch(() => {});
    }
    await w.page.close().catch(() => {});
    if (DRY) console.log(`     ${name}: step ${n}, ${mine - from} checks`);
    counted.chromium += mine - from;
    if (MAIN.includes(n)) counted.others += mine - from;
  };

  await step(1, "typed, then reloaded", async () => {
    const p = await project("一");
    await w.open(p.path);
    await w.type("把价格写大一点");
    await w.reload();
    check("1: the words are there after a reload", await w.says("把价格写大一点"), await w.box.inputValue());
  });

  await step(2, "away and back", async () => {
    const p = await project("二");
    await w.open(p.path);
    await w.type("改短一点");
    await w.show(null);
    await w.page.locator("header a").first().click();
    await w.page.waitForURL(/\/home/);
    const kept = await w.page.evaluate("JSON.stringify(Object.entries(sessionStorage))");
    await w.page.goBack();
    await w.page.waitForURL(`**${p.path}`);
    check("2: the words are there after Back", await w.says("改短一点"), [await w.box.inputValue(), kept]);
    await w.page.goForward();
    await w.page.waitForURL(/\/home/);
    await w.page.goBack();
    await w.page.waitForURL(`**${p.path}`);
    check("2: and after Forward and Back", await w.says("改短一点"), await w.box.inputValue());
  });

  await step(3, "emptied", async () => {
    const p = await project("三");
    await w.open(p.path);
    await w.type("改短一点");
    await w.reload();
    await w.says("改短一点");
    await w.type("");
    await w.reload();
    check("3: an emptied box stays empty", await w.stays(""), await w.box.inputValue());
  });

  await step(4, "sent without a connection", async () => {
    const p = await project("四");
    await w.open(p.path);
    await w.type("改短一点");
    await w.fail();
    await w.submit();
    await until(() => w.sent.length === 1);
    await w.reload();
    await w.unroute();
    check("4: the words are back in the box, once", await w.says("改短一点"), await w.box.inputValue());
    check("4: and the server has nothing of them", (await said(p.id)).length === 0);
  });

  await step(5, "sent, and reloaded while the AI writes", async () => {
    const p = await project("五");
    await w.open(p.path);
    await w.type("改短一点");
    await w.submit();
    await until(async () => (await said(p.id)).length === 1);
    await w.reload();
    check("5: the box is empty", await w.stays(""), await w.box.inputValue());
    await w.show("工具");
    check("5: and the request stands in the conversation once", await until(async () => await w.tools.getByText("改短一点", { exact: true }).count() === 1) && (await said(p.id)).length === 1, await w.tools.innerText());
  });

  await step(6, "files", async () => {
    const p = await project("六"), there = ["乙客户报价单-2026年12月-最终版.txt", "给丙客户的运费和保险说明.txt"], coming = "还在传的合同-第三次修改.txt";
    const files = (names: string[]) => w.tools.locator("input[type=file]").setInputFiles(names.map((n) => ({ name: n, mimeType: "text/plain", buffer: Buffer.from("交期 45 天") })));
    const join = (names: string[]) => names.join(lang === "zh" ? "、" : ", ");
    await w.open(p.path);
    await w.show("工具");
    await files(there);
    check("6: the files arrive", await until(async () => (await sources(p.id)).length === 2 && await w.send.isEnabled()), await sources(p.id));
    let held = 0;
    await w.page.route(/\/api\/uploads\?t=/, () => { held++; });
    await files([coming]);
    await until(() => held === 1);
    await w.reload();
    await w.unroute();
    await w.show("工具");
    await w.note.first().waitFor();
    const lines = (await w.note.first().locator("p").allInnerTexts()).map((l: string) => l.trim());
    check("6: it says which files are in the sources and which were still uploading, word for word", lines.length === 2 && [join(there), join([...there].reverse())].some((n) => lines[0] === W.there(n)) && lines[1] === W.coming(coming), lines);
    check("6: none is shown as attached, and nothing can be sent", await w.tools.getByRole("button", { name: t("移除"), exact: true }).count() === 0 && await w.send.isDisabled());
    const clear = async () => w.box.evaluate((el: any) => {
      const send = el.form.querySelector("button[type=submit]"), note = el.form.parentElement.querySelector("[role=status].note"), n = note?.getBoundingClientRect(), view = el.ownerDocument.defaultView;
      // no named function in here: tsx would wrap it in a helper that the page does not have
      return [el, send].map((x) => {
        const r = x.getBoundingClientRect(), hit = el.ownerDocument.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { seen: hit === x || x.contains(hit), inside: r.top >= 0 && r.left >= 0 && r.bottom <= view.innerHeight && r.right <= view.innerWidth, apart: !!n && (n.bottom <= r.top || n.top >= r.bottom), tall: r.height >= 20 };
      });
    }) as Promise<Record<string, boolean>[]>;
    const seen = await clear();
    check("6: the note covers neither the box nor the button", seen.length === 2 && seen.every((x) => Object.values(x).every(Boolean)), seen);
    await shot("6-files");
    await w.type("第一行\n第二行\n第三行\n第四行\n第五行\n第六行");
    const long = await clear();
    check("6: nor when the box has grown", long.length === 2 && long.every((x) => Object.values(x).every(Boolean)), long);
    await w.show("页面");
    check("6: the files it calls uploaded are in the list of sources", (await Promise.all(there.map((f) => w.page.locator(`aside[aria-label="${t("页面")}"] [title="${f}"]`).count()))).every((n) => n > 0));
    await w.show("工具");
    await w.note.first().getByRole("button", { name: t("关闭"), exact: true }).click();
    await w.reload();
    check("6: closed, it does not come back", await w.stays("第一行\n第二行\n第三行\n第四行\n第五行\n第六行") && await w.note.count() === 0);
  });

  await step(7, "two tabs", async () => {
    const p = await project("七"), second = await openTab();
    await w.open(p.path);
    await second.open(p.path);
    await w.type("甲");
    await second.type("乙");
    await w.reload();
    await second.reload();
    check("7: each tab has its own words", await w.says("甲") && await second.says("乙"), [await w.box.inputValue(), await second.box.inputValue()]);
    await second.page.close();
  });

  await step(8, "two accounts", async () => {
    const p = await project("八");
    await w.open(p.path);
    await w.type("甲的话");
    await signIn(colleague.id);
    await w.open(p.path);
    check("8: another account in the same tab gets nothing of it", await w.box.count() === 1 && await w.stays(""), await w.text());
    await signIn(me.id);
    await w.open(p.path);
    check("8: and it is still there for the first", await w.says("甲的话"), await w.box.inputValue());
  });

  await step(9, "from the home page", async () => {
    await w.open("/home");
    await w.page.getByRole("button", { name: t(slides ? "幻灯片" : "自由页面"), exact: true }).click();
    await w.page.getByLabel(t("要做什么"), { exact: true }).fill("做一份报价");
    await w.page.getByRole("button", { name: t("发送"), exact: true }).click();
    await w.page.waitForURL(/\/(slides|pages)\/[0-9a-f-]{36}/, { timeout: 30_000 });
    const id = DRY ? (await project("九")).id : w.page.url().match(/[0-9a-f-]{36}/)![0] as string;
    check("9: the first sentence is sent once", await until(async () => (await said(id)).length === 1) && w.sent.length === 1 && w.sent[0].message === "做一份报价", w.sent);
    check("9: and the box is empty", await w.stays(""), await w.box.inputValue());
    await w.reload();
    check("9: also after a reload, and it is not sent again", await w.stays("") && w.sent.length === 1 && (await said(id)).length === 1, w.sent);
  });

  await step(10, "a window the address opened", async () => {
    const p = await project("十");
    await w.open("/home");
    await w.open(`${p.path}?tab=publish&keep=1`);
    check("10: the address opens the window", await until(async () => await w.title() === t(slides ? "发布与分享" : "发布")), await w.title());
    const entries = await w.page.evaluate("window.walkMark = 1, history.length");
    await w.close();
    check("10: closed, it is out of the address, which keeps the rest", await until(() => w.query() === "?keep=1"), w.query());
    check("10: without a new load or a new entry", await w.page.evaluate("window.walkMark") === 1 && await w.page.evaluate("history.length") === entries);
    await w.reload();
    check("10: it stays closed after a reload", await w.quiet());
    await w.page.locator("header a").first().click();
    await w.page.waitForURL(/\/home/);
    await w.page.goBack();
    await w.page.waitForURL(`**${p.path}?keep=1`);
    check("10: and after going home and Back", await w.quiet() && w.query() === "?keep=1", w.query());
  });

  /** Publishes in the window that is open. */
  const publishNow = () => w.dialog.getByRole("button", { name: t("发布"), exact: true }).click();
  const done = () => t("已发布第 {n} 版。客户手里已打开的页面会在 60 秒内提示刷新。", { n: 1 });
  const live = async (id: string) => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];

  await step(11, "published", async () => {
    const p = await project("十一");
    await w.open(p.path);
    await w.publish.click();
    await w.dialog.waitFor();
    await publishNow();
    check("11: it says that it is published", await until(async () => (await w.dialog.innerText()).includes(done())), await w.text());
    check("11: which leaves the address at once", await until(() => !w.query().includes("published")), w.query());
    await w.close();
    if (slides) check("11: the page says so under the window too", await until(async () => await w.page.locator("main [role=status].note").filter({ hasText: t("已发布") }).count() === 1), await w.text());
    check("11: closed, the address asks for nothing", await until(() => w.query() === ""), w.query());
    await w.reload();
    check("11: after a reload nothing opens and nothing is said", await w.quiet() && await w.page.locator("main [role=status].note").count() === 0 && !(await w.text()).includes(done()), await w.text());
  });

  await step(12, "refused", async () => {
    const p = await project("十二"), why = sentence(lang, msg("forbidden"));
    await w.open(`${p.path}?tab=publish&${errorQuery(msg("forbidden"))}`);
    check("12: the window says why", await until(async () => (await w.dialog.innerText()).includes(why)), await w.text());
    check("12: the reason leaves the address", await until(() => !w.query().includes("error")), w.query());
    await w.close();
    await w.publish.click();
    await w.dialog.waitFor();
    check("12: opened again, the window does not say it", !(await w.dialog.innerText()).includes(why));
  });

  await step(13, "Back out of a window", async () => {
    const p = await project("十三");
    await w.open("/home");
    await w.open(`${p.path}?tab=versions`);
    check("13: the window is open", await until(async () => await w.title() === t("版本")), await w.title());
    await w.page.goBack();
    check("13: Back leaves the studio", await until(() => w.page.url().includes("/home")) && await w.quiet(), w.page.url());
  });

  await step(14, "a window over what is being typed", async () => {
    const p = await project("十四"), typed = "# 封面\n\n刚打的几个字";
    await w.open(`${p.path}?tab=versions`);
    await until(async () => await w.title() !== null);
    await w.close();
    const text = w.tools.locator("textarea").first();
    if (slides) await w.panel("高级@panel"); else await w.show("工具");
    await text.fill(typed);
    await w.show(null);
    await w.publish.click();
    await w.dialog.waitFor();
    await w.close();
    check("14: what was typed is still there after a window opened and closed", await until(async () => (await text.inputValue()).trim() === typed), await text.inputValue());
    if (slides) check("14: and was saved", await until(async () => (await markdown(p.id)).includes("刚打的几个字")), await markdown(p.id));
    else { await w.reload(); check("14: and survives a reload", await w.says(typed), await w.box.inputValue()); }
  });

  await step(15, "the link in a reminder mail", async () => {
    const p = await project("十五");
    const open = () => w.tools.locator('button[aria-pressed="true"]').filter({ hasText: t("谁看了") }).count();
    await w.open(`${p.path}?tab=analytics`);
    check("15: it opens the readers", await until(async () => await open() === 1));
    await w.reload();
    check("15: and still does after a reload", await until(async () => await open() === 1) && w.query() === "?tab=analytics", w.query());
  });

  if (slides) await step(16, "an old link to the styles", async () => {
    const p = await project("十六");
    await w.open(`${p.path}?pick=vault`);
    check("16: it opens the styles", await until(async () => await w.title() === t("换个风格")), await w.title());
    await w.close();
    await w.reload();
    check("16: closed, they do not open again", await w.quiet() && w.query() === "", w.query());
  });

  await step(17, "nothing to publish", async () => {
    const p = await project("十七", ""), names = slides ? ["提交", "放映", "发布"] : ["发布"];
    const state = () => Promise.all(names.map(async (zh) => { const b = w.page.locator(`header button[aria-label="${t(zh)}"]`); return [await b.isDisabled(), await b.getAttribute("title")]; }));
    await w.open(p.path);
    const empty = await state();
    check("17: without content the buttons are grey and say why", empty.every(([off, why]) => off === true && why === W.empty), empty);
    await shot("17-empty");
    await fill(p.id, md(...THREE));
    await w.reload();
    const full = await state();
    check("17: with content they can be pressed", full.every(([off, why]) => off === false && why === null), full);
  });

  if (slides) await step(18, "a live link of slides that were emptied", async () => {
    const p = await project("十八");
    await w.open(p.path);
    await w.publish.click();
    await w.dialog.waitFor();
    await publishNow();
    await until(async () => !!(await live(p.id)));
    await fill(p.id, "");
    await w.open(p.path);
    check("18: the button still works", await until(() => w.publish.isEnabled()));
    await w.publish.click();
    await w.dialog.waitFor();
    w.plan.push(true);
    await w.dialog.getByRole("button", { name: t("撤回链接"), exact: true }).click();
    check("18: and the link can be revoked", await until(async () => !!(await live(p.id))?.revokedAt));
  });

  /** A request about slide 2 that did not go through, in this very tab. */
  const failed = async (title: string) => {
    const p = await project(title);
    await w.open(p.path);
    await w.pick(2);
    await w.type("改短一点");
    await w.fail();
    await w.submit();
    await until(() => w.sent.length === 1);
    // the turn is over when it can be tried again; until then the studio does not ask the server about others
    await until(async () => await w.page.locator("main").getByRole("button", { name: t("重试"), exact: true, includeHidden: true }).count() === 1);
    await w.unroute();
    return p;
  };
  /** Which slides the AI changed; the made-up model leaves a mark in the one it was sent. */
  const revised = async (id: string) => splitSlides(await markdown(id)).flatMap((s, i) => (s.includes("revised:") ? [i + 1] : []));

  if (slides) await step(19, "retry, nothing changed", async () => {
    const p = await failed("十九");
    await w.retry();
    check("19: it is sent again without a question, for slide 2", await until(() => w.sent.length === 2) && w.asked.length === 0 && w.sent[1].slideIndex === 1, [w.asked, w.sent]);
    check("19: and slide 2 is the one that changed", await until(async () => JSON.stringify(await revised(p.id)) === "[2]", 40_000), await markdown(p.id));
  });

  /** The person comes back to this window; says how it went when it did not show the other order at once. */
  const look = async (times = 5) => {
    const second = w.page.locator(`aside[aria-label="${t("页面")}"] nav button`).nth(1);
    for (let n = 1; n <= times; n++) {
      const at = Date.now() - w.opened, from = w.net.length;
      const hidden = await w.page.evaluate("window.dispatchEvent(new Event('focus')), document.visibilityState + ' ' + document.hasFocus()");
      const shown = await until(async () => await second.getAttribute("title") === "交期", 4_000);
      if (n > 1 || !shown || times === 1) console.log(`     ${name}: look ${n} at ${at}: ${shown ? "shown" : "NOT shown"}, ${hidden}`, JSON.stringify(w.net.slice(shown ? from : 0)));
      if (shown) return;
    }
  };
  if (slides) for (const [how, now, change] of [
    ["one was added before it", "新的一页", async () => { await w.pick(1); await w.panel("高级@panel"); await w.tools.locator("textarea").first().fill("# 封面\n\n---\n\n## 新的一页"); }],
    ["one before it was deleted", "交期", async () => { await w.pick(1); await w.panel("高级@panel"); w.plan.push(true); await w.tools.getByRole("button", { name: t("删除此页"), exact: true }).click(); await until(() => w.asked.length === 1); w.asked.length = 0; }],
    ["another window put them in another order", "交期", async (id: string) => { await fill(id, md(THREE[0], THREE[2], THREE[1])); await look(); }],
    ["the slide there has no title", null, async () => { await w.pick(1); await w.panel("高级@panel"); await w.tools.locator("textarea").first().fill("# 封面\n\n---\n\n只有一句话"); }],
  ] as [string, string | null, (id: string) => Promise<void>][]) await step(20, how, async () => {
    const p = await failed(`二十 ${how}`);
    await change(p.id);
    const second = w.page.locator(`aside[aria-label="${t("页面")}"] nav button`).nth(1);
    await until(async () => (await second.getAttribute("title")) === (now ?? "第 2 页"));
    await w.retry();
    check(`20, ${how}: it asks, and names the slide that is there now`, await until(() => w.asked.length === 1) && w.asked[0] === (now ? W.ask(now) : W.untitled), w.asked);
    await w.page.waitForTimeout(500);
    check(`20, ${how}: after a no nothing was sent`, w.sent.length === 1 && (await said(p.id)).length === 0, w.sent);
    w.plan.push(true);
    await w.retry();
    check(`20, ${how}: after a yes that slide is the one that changed`, await until(async () => JSON.stringify(await revised(p.id)) === "[2]", 40_000) && w.sent.length === 2 && splitSlides(await markdown(p.id))[1].includes(now ?? "只有一句话"), await markdown(p.id));
  });

  // Only told, not judged: whether looking once is enough.
  if (slides && engine === "webkit") for (let n = 0; n < 4; n++) await step(20, `probe ${n}`, async () => {
    const p = await failed(`probe ${n}`);
    await fill(p.id, md(THREE[0], THREE[2], THREE[1]));
    await look(1);
  });

  if (slides) await step(21, "retry after a reload", async () => {
    const p = await project("二十一");
    await db.insert(deckMessages).values({ deckId: p.id, userId: me.id, role: "user", content: "改短一点", slideIndex: 1, attachments: [] });
    await w.open(p.path);
    await w.retry();
    check("21: nothing is known about the slide, so it asks", await until(() => w.asked.length === 1) && w.asked[0] === W.ask("价格"), w.asked);
    await w.page.waitForTimeout(500);
    check("21: and sends nothing without a yes", w.sent.length === 0, w.sent);
  });

  if (slides) await step(22, "retry when there is no such slide", async () => {
    const p = await project("二十二", md(THREE[0]));
    await db.insert(deckMessages).values({ deckId: p.id, userId: me.id, role: "user", content: "改短一点", slideIndex: 1, attachments: [] });
    await w.open(p.path);
    await w.type("不要改短一点");
    w.plan.push(true);
    await w.retry();
    check("22: it says so", await until(() => w.asked.length === 1) && w.asked[0] === W.none, w.asked);
    check("22: the request is in the box with what was there, and nothing was sent", await w.says("改短一点\n\n不要改短一点") && w.sent.length === 0, await w.box.inputValue());
    await w.reload();
    check("22: both are there after a reload", await w.says("改短一点\n\n不要改短一点"), await w.box.inputValue());
  });

  await context.close();
}

/** Stands in for a browser: every call answers with itself, so that the script runs to its end. */
const nothing: any = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : key === "url" ? () => `${SITE}/home` : key === "allInnerTexts" ? async () => [] : key === "evaluate" ? async () => [] : key === "innerText" || key === "inputValue" || key === "getAttribute" ? async () => "" : key === Symbol.toPrimitive ? () => "" : nothing),
  apply: () => nothing,
});

const browser = DRY ? nothing : await web("playwright-core")[part].launch();
// one view at a time in each kind, two kinds side by side
await Promise.all(KINDS.map(async (kind) => {
  for (const view of VIEWS) await walk(part, browser, view, kind).catch((e) => { broke++; console.log(`FAIL ${part} ${view.join("-")} ${kind}`, String(e?.stack ?? e).slice(0, 900)); });
}));
if (DRY) {
  console.log(`dry run: ${broke} steps broke off; checks: ${JSON.stringify(counted)}`);
  process.exit(broke || counted.chromium !== EXPECTED.chromium || counted.others !== EXPECTED.firefox || counted.others !== EXPECTED.webkit ? 1 : 0);
}
await browser.close();
const expected = EXPECTED[part];
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}, steps that broke off ${broke}`);
process.exit(ran === expected && passed === expected && !broke ? 0 : 1);
