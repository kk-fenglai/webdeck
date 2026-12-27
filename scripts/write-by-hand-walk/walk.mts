// Temporary: slides written, laid out and published without any AI, in real browsers against a production build.
//   walk.mts seed   |   walk.mts chromium|firefox|webkit desktop|phone zh|en   |   walk.mts chromium more
import { appendFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { deckCharts, deckMessages, deckValues, decks, members, orgs, publications, users } from "../../apps/web/lib/db/schema";
import { TEXTS } from "./texts";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Lang = "zh" | "en";
const [engine, size = "desktop", language = "zh"] = process.argv.slice(2) as [string, string, Lang];
if (engine === "seed") {
  await db.insert(users).values((["zh", "en"] as const).flatMap((lang) => ["ann", "ben", "cat"].map((id) => ({ id: `${id}-${lang}`, email: `${id}-${lang}@example.com`, name: `${id} lin`, lang }))));
  await db.insert(orgs).values({ id: "o", slug: "o", name: "示例公司" });
  await db.insert(members).values((["zh", "en"] as const).flatMap((lang) => ["ann", "ben", "cat"].map((id) => ({ orgId: "o", userId: `${id}-${lang}`, role: id === "cat" ? "member" as const : "admin" as const }))));
  process.exit(0);
}
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", part = `${engine}-${size}-${language}`;
let ran = 0, passed = 0, broke = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
const note = (what: string, more: unknown) => console.log(`note ${part}: ${what}:`, typeof more === "string" ? more : JSON.stringify(more));
const until = async (ok: () => Promise<boolean> | boolean, ms = 15_000) => { for (const end = Date.now() + ms; ;) { if (await ok()) return true; if (Date.now() >= end) return false; await new Promise((r) => setTimeout(r, 100)); } };
const flat = (s: string) => s.replace(/\s/g, "");
const want = (t: string) => flat(t.split("\n").filter((l) => !/^---\s*$/.test(l)).join(""));
const seed = async (id: string, more: Partial<typeof decks.$inferInsert> = {}) => { const mine = `${part}-${id}`; await db.insert(decks).values({ id: mine, orgId: "o", ownerId: "ann-zh", kind: "slides", title: "安全培训", lang: "zh-CN", theme: "light", markdown: "", visibility: "org", ...more }); return mine; };
const saved = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0].markdown;
const browser = await web("playwright-core")[engine].launch();

const SAYS = {
  zh: {
    home: "你也可以新建工程自己写。", start: "新建工程自己写", create: "创建并进入工作台", write: "自己写", more: "--- 分页", tools: "工具", advanced: "高级", publish: "发布", undo: "撤销", redo: "重做", saved: "已保存", mine: "用我的", theirs: "用最新的", retry: "重试", send: "发送",
    desktop: "还没有内容。在右边说一句话，或拖入文件，也可以自己写。", phone: "还没有内容。点右上角的「工具」，说一句话或添加文件，也可以自己写。", failed: "也可以自己写。", hint: "在这里写，或粘贴写好的文字。", marks: "--- 分页 · # 标题 · ", name: "安全培训",
  },
  en: {
    home: "You can also start a project and write it yourself.", start: "start a project and write it yourself", create: "Create and open the studio", write: "write it yourself", more: "--- new slide", tools: "Tools", advanced: "Advanced", publish: "Publish", undo: "Undo", redo: "Redo", saved: "Saved", mine: "Use mine", theirs: "Use the latest", retry: "retry", send: "Send",
    desktop: "Nothing here yet. Say something on the right, drop files, or write it yourself.", phone: "Nothing here yet. Tap Tools at the top right to say something or add files, or write it yourself.", failed: "Or write it yourself.", hint: "Write here, or paste text you already have.", marks: "--- new slide · # heading · ", name: "Safety training",
  },
};
const SECOND = { zh: "第二页\n1. 带好安全帽\n2. 10*20 cm 的牌子\n[[待补充: 名字]]\n# 3 号仓库", en: "Second slide\n1. Wear a helmet\n2. Signs of 10*20 cm\n[[待补充: name]]\n# 3 is the store" };

async function device(who: string, lang: Lang, phone: boolean) {
  const w = SAYS[lang];
  const screen = { viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: phone ? 2 : 1, ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}), colorScheme: "light", locale: lang === "zh" ? "zh-CN" : "en-GB", timezoneId: "Asia/Shanghai" };
  const context = await browser.newContext(screen);
  await context.route((u: URL) => u.origin !== SITE, (r: any) => r.abort());
  const session = await encode({ token: { sub: `${who}-${lang}` }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], [COOKIE, session]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const errors: string[] = [];
  page.on("pageerror", (e: any) => errors.push(String(e).slice(0, 300)));
  const tools = page.locator(`aside[aria-label="${w.tools}"]`), box = tools.locator(`textarea[aria-label^="${lang === "zh" ? "第" : "Slide"} "]`);
  return {
    context, page, tools, box, w, phone, screen, errors,
    go: async (path: string) => { await page.goto(SITE + path, { waitUntil: "load" }); await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => {}); },
    shot: async (n: string, of: any = page) => {
      await of.waitForTimeout(900);
      const data: Buffer = await of.screenshot({ type: "jpeg", quality: 50 });
      appendFileSync(`/tmp/shots.txt.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${n} ${i} ${d}\n`).join(""));
    },
    openTools: async () => { if (phone && !(await tools.isVisible())) await page.locator("header").getByRole("button", { name: w.tools, exact: true }).click(); },
    closeTools: async () => { if (phone && (await tools.isVisible())) { await page.keyboard.press("Escape"); await tools.waitFor({ state: "hidden" }); } },
    advanced: async () => { await tools.getByRole("button", { name: w.advanced, exact: true }).click(); },
    write: () => page.locator("main").getByRole("button", { name: w.write, exact: true }).click(),
    /** Puts `text` on the clipboard with the keys, from a field of its own. */
    copy: async (text: string) => {
      await page.evaluate((s: string) => { const f = document.createElement("textarea"); f.id = "copy"; f.style.cssText = "position:fixed;top:0;left:0;z-index:999"; f.value = s; document.body.append(f); f.focus(); f.select(); }, text);
      await page.keyboard.press("Control+c");
      await page.evaluate(() => document.getElementById("copy")!.remove());
    },
    paste: () => page.keyboard.press("Control+v"),
    /** What the preview shows, slide by slide. */
    slides: async (): Promise<string[]> => (await Promise.all(page.frames().slice(1).map((f: any) => f.evaluate(() => [...document.querySelectorAll(".slide")].map((s) => (s as HTMLElement).innerText)).catch(() => [])))).flat(),
    sideways: () => page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]) as Promise<number[]>,
  };
}
type Device = Awaited<ReturnType<typeof device>>;
const step = async (name: string, who: string, lang: Lang, phone: boolean, run: (d: Device) => Promise<void>) => {
  const d = await device(who, lang, phone);
  try { await run(d); check(`${name}: no error on the page`, !d.errors.length, d.errors); }
  catch (e) { broke++; console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 700)); await d.shot(`broke-${name}`).catch(() => {}); }
  await d.context.close();
};
const caretAt = (d: Device, at: number) => d.box.evaluate((e: HTMLTextAreaElement, n: number) => { e.focus(); e.setSelectionRange(n, n); }, at);
const inBox = (d: Device) => d.box.evaluate((e: Element) => document.activeElement === e) as Promise<boolean>;

async function path(lang: Lang, phone: boolean) {
  const first = lang === "zh" ? TEXTS.讲师 : TEXTS.英文, second = SECOND[lang], both = [flat(first), flat(second)];
  await step("the whole way", "ann", lang, phone, async (d) => {
    const { w, page } = d;
    await d.go("/home");
    const said = page.locator("#ai-unavailable");
    check("home says one can write without the AI", flat(await said.innerText()).includes(flat(w.home)), await said.innerText());
    check("home does not scroll sideways", (([is, room]) => is <= room)(await d.sideways()), await d.sideways());
    await d.shot("1-home");
    await said.getByRole("button", { name: w.start, exact: true }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.locator("input").first().fill(w.name);
    await d.shot("2-new-project");
    await dialog.getByRole("button", { name: w.create, exact: true }).click();
    await page.waitForURL(/\/slides\/[^/?]+/);
    const id = new URL(page.url()).pathname.split("/")[2];
    const start = page.locator("main").getByText(phone ? w.phone : w.desktop, { exact: true });
    await start.waitFor();
    check("the empty preview says one can write, on the screen", await start.isVisible());
    if (phone) check("the button it names is there", await page.locator("header").getByRole("button", { name: w.tools, exact: true }).isVisible());
    await d.shot("3-empty");
    await d.copy(first);
    await d.write();
    check("自己写 opens the box, and the caret is in it", await d.box.isVisible() && await inBox(d));
    check("the box says what it is for", await d.box.getAttribute("placeholder") === w.hint);
    check("the marks are said below it", (await d.tools.innerText()).includes(w.marks), await d.tools.innerText());
    await d.shot("4-box");
    await d.paste();
    check("the preview shows every character of the paste", await until(async () => flat((await d.slides()).join("")) === both[0]), [await d.box.inputValue(), await d.slides()]);
    await d.shot("5-pasted-box");
    await d.closeTools();
    await d.shot("6-pasted-preview");
    await d.openTools();
    await d.copy(second);
    await d.tools.getByRole("button", { name: w.more, exact: true }).click();
    check("the words for a new slide put the caret into the box", await inBox(d));
    await d.paste();
    const two = async () => { const s = await d.slides(); return s.length === 2 && s.every((text, i) => flat(text) === both[i]); };
    check("the second paste is a slide of its own, with every character, [[待补充: …]] too", await until(two), await d.slides());
    await d.shot("7-second-slide");
    const written = await d.box.inputValue();
    check("it is saved", await until(async () => (await saved(id)).trim() === written.trim()), [await saved(id), written]);
    const way = async (name: string, keys: string) => { if (phone) await d.tools.getByRole("button", { name, exact: true }).click(); else { await page.keyboard.press(keys); } };
    let steps = 0;
    for (; steps < 8 && await d.box.inputValue() !== ""; steps++) { await way(w.undo, "Control+z"); await page.waitForTimeout(150); }
    check("undo goes back to the empty box", await d.box.inputValue() === "", [steps, await d.box.inputValue()]);
    note("undone in steps", String(steps));
    check("that is saved, and the preview says how to start", await until(async () => await saved(id) === "") && await until(() => page.locator("main").getByText(phone ? w.phone : w.desktop, { exact: true }).count().then((n: number) => n > 0)), await saved(id));
    if (!phone) check("the studio says it is saved", await until(() => page.locator("header [role=status]").innerText().then((s: string) => s === w.saved)), await page.locator("header [role=status]").innerText());
    await d.shot("8-undone");
    for (let i = 0; i < steps; i++) { await way(w.redo, "Control+Shift+z"); await page.waitForTimeout(150); }
    check("redo brings all of it back", await until(two) && await until(async () => (await saved(id)).trim() === written.trim()), [await d.slides(), await saved(id)]);
    await d.closeTools();
    check("the studio does not scroll sideways", (([is, room]) => is <= room)(await d.sideways()), await d.sideways());
    await page.locator("header").getByRole("button", { name: w.publish, exact: true }).click();
    await page.locator("dialog[open]").getByRole("button", { name: w.publish, exact: true }).click();
    const link = async () => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];
    check("it can be published", await until(async () => !!await link()));
    const guest = await browser.newContext(d.screen), reader = await guest.newPage();
    const { slug } = await link();
    check("the public link opens", (await reader.goto(`${SITE}/p/${slug}`, { waitUntil: "load" }))?.status() === 200);
    let text = "";
    const all = async () => (text = flat((await Promise.all(reader.frames().map((f: any) => f.evaluate(() => [...document.querySelectorAll(".slide")].map((s) => (s as HTMLElement).innerText).join("")).catch(() => "")))).join(""))) === both.join("");
    check("the public page shows every character of both", await until(all), text);
    await d.shot("9-public", reader);
    await guest.close();
    if (part !== "chromium-desktop-zh") return;
    const res = await page.request.get(`${SITE}/api/decks/${id}/pdf`, { timeout: 60_000 });
    check("the PDF is made", res.ok(), res.status());
    writeFileSync("/tmp/out.pdf", await res.body());
    const pdf = flat(execFileSync("pdftotext", ["-raw", "/tmp/out.pdf", "-"]).toString());
    note("pages of the PDF", execFileSync("pdfinfo", ["/tmp/out.pdf"]).toString().match(/Pages:\s+\d+/)?.[0]);
    note("lines not found in one piece in the PDF", `${first}\n${second}`.split("\n").map(flat).filter((l) => l && !pdf.includes(l)));
  });
  await step("a new slide behind the caret", "ann", lang, phone, async (d) => {
    const id = await seed("caret", { markdown: "甲\n\n乙\n" });
    await d.go(`/slides/${id}?tab=text`);
    await d.openTools();
    await caretAt(d, 1);
    const more = d.tools.getByRole("button", { name: d.w.more, exact: true });
    await (phone ? more.tap() : more.click());
    check("the words part the slide where the caret is", await d.box.inputValue() === "甲\n\n---\n\n乙" && await inBox(d), await d.box.inputValue());
    await d.page.keyboard.type("丙");
    check("and typing goes on between the two", await until(async () => await saved(id) === "甲\n\n---\n\n丙乙\n"), await saved(id));
  });
}

async function more() {
  for (const [name, text] of Object.entries(TEXTS)) if (name !== "讲师") await step(`paste of ${name}`, "ann", "zh", false, async (d) => {
    const said = name === "标记多" ? text.replace(/^# .*\n/, "") : text;
    await d.go(`/slides/${await seed(`t${Object.keys(TEXTS).indexOf(name)}`)}`);
    await d.copy(said); await d.write(); await d.paste();
    check(`${name}: every character is shown`, await until(async () => flat((await d.slides()).join("")) === want(said), 8_000), await d.slides());
    await d.shot(`paste-${name}`);
  });
  const compose = async (d: Device) => {
    const cdp = await d.context.newCDPSession(d.page);
    for (const text of ["n", "ni", "ni'h", "ni'hao"]) await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    return () => cdp.send("Input.insertText", { text: "你好" });
  };
  await step("an input method", "ann", "zh", false, async (d) => {
    const id = await seed("ime");
    await d.go(`/slides/${id}`); await d.write();
    const done = await compose(d);
    check("the box shows what is composed, and nothing of it is saved", await d.box.inputValue() === "ni'hao" && await saved(id) === "", await d.box.inputValue());
    await done();
    await d.page.keyboard.type("，大家");
    check("then the words are there once", await until(async () => await saved(id) === "你好，大家\n") && await d.box.inputValue() === "你好，大家", [await saved(id), await d.box.inputValue()]);
  });
  const asked = async (d: Device) => await until(async () => await d.page.getByRole("button", { name: d.w.mine }).first().isVisible() && await d.page.getByRole("button", { name: d.w.theirs }).first().isVisible());
  await step("somebody else's first words while an input method composes", "ann", "zh", false, async (d) => {
    const id = await seed("late");
    await d.go(`/slides/${id}`); await d.write();
    const done = await compose(d);
    await db.update(decks).set({ markdown: "同事的\n", updatedAt: new Date() }).where(eq(decks.id, id));
    await done();
    check("the person is asked, and both are still there", await asked(d) && await d.box.inputValue() === "你好" && await saved(id) === "同事的\n", [await d.box.inputValue(), await saved(id)]);
    await d.shot("asked-composing");
  });
  await step("two people", "ann", "zh", false, async (d) => {
    const id = await seed("two"), other = await device("ben", "zh", false);
    for (const who of [d, other]) await who.go(`/slides/${id}`);
    for (const [who, text] of [[d, "甲写的"], [other, "乙写的"]] as const) { await who.write(); await who.page.keyboard.type(text); if (who === d) await until(async () => await saved(id) === "甲写的\n"); }
    check("the second is asked, and has both ways to choose from", await asked(other) && await other.box.inputValue() === "乙写的" && await saved(id) === "甲写的\n", [await saved(id), await other.box.inputValue()]);
    await other.shot("asked-two");
    await other.page.getByRole("button", { name: other.w.mine }).first().click();
    check("their own is what stays when they say so", await until(async () => await saved(id) === "乙写的\n"), await saved(id));
    await other.context.close();
  });
  const noWay = async (d: Device) => { await d.advanced(); return await d.box.count() === 0 && await d.page.getByRole("button", { name: d.w.write, exact: true }).count() === 0; };
  await step("only looking", "cat", "zh", false, async (d) => {
    await d.go(`/slides/${await seed("view")}`);
    check("who may only look sees no box and no 自己写", await noWay(d));
    await d.shot("view-only");
  });
  await step("the AI writes for somebody", "ann", "zh", false, async (d) => {
    await d.go(`/slides/${await seed("held", { lockedBy: "ben-zh", lockedUntil: new Date(Date.now() + 600_000) })}`);
    check("then there is no box and no 自己写", await noWay(d));
    await d.shot("ai-writing");
  });
  for (const lang of ["zh", "en"] as const) for (const phone of [false, true]) await step(`after the AI failed, ${lang} ${phone ? "phone" : "desktop"}`, "ann", lang, phone, async (d) => {
    const id = await seed(`failed-${lang}-${phone}`, { ownerId: `ann-${lang}` });
    await db.insert(deckMessages).values({ deckId: id, userId: `ann-${lang}`, role: "user", content: "写一份培训方案" });
    await d.go(`/slides/${id}`);
    const main = d.page.locator("main");
    check(`${lang} ${phone}: writing stands beside trying again`, await until(() => main.getByRole("button", { name: d.w.write, exact: true }).isVisible()) && await main.getByRole("button", { name: d.w.retry, exact: true }).isVisible() && flat(await main.innerText()).includes(flat(d.w.failed)), await main.innerText());
    await d.shot(`failed-${lang}-${phone ? "phone" : "desktop"}`);
    await d.write();
    check(`${lang} ${phone}: and it opens the box`, await d.box.isVisible() && await inBox(d));
  });
  await step("an empty free page", "ann", "zh", true, async (d) => {
    await d.go(`/pages/${await seed("free", { kind: "page" })}`);
    check("a free page names the same button and offers no box", (await d.page.locator("main").innerText()).includes("还没有内容。点右上角的「工具」，说一句话或添加文件。"), await d.page.locator("main").innerText());
    await d.shot("free-page");
  });
}

/** The paste alone, after it came to add fewer signs. */
const SIGNS = "报价说明\n见 [1] 和 [附件]，[[附件]] 随后寄出\n安全帽，型号 <A1>，温度 < 30，a<b\n1. 规格 10*20*30 cm，3~5 天\n价格*不含税，运费*另计\n王经理 <wang@example.com>\n[1]: 说明，A&copy;B\nwww.example.com/a_b</p>\n<!-- 注释 -->\n{{total}}\n[[待补充: 名字]]\n{{src: 表.xlsx}} {{v:total}} {{chart: a}}\nhttps://example.com/?a=1&amp;b=2";
const IN_THE_BOX = "报价说明\n\n见 [1] 和 [附件]，[[附件]] 随后寄出\n\n安全帽，型号 <A1>，温度 < 30，a<b\n\n1\\. 规格 10*20*30 cm，3~5 天\n\n价格*不含税，运费\\*另计\n\n王经理 \\<wang@example.com>\n\n[1\\]: 说明，A\\&copy;B\n\nwww\\.example.com/a_b</p\\>\n\n<\\!-- 注释 -->\n\n{{total}}\n\n&#91;[待补充: 名字]]\n\n&#123;{src: 表.xlsx}} &#123;{v:total}} &#123;{chart: a}}\n\nhttps://example.com/?a=1&amp;amp;b=2";
async function pastes(phone: boolean) {
  const all: Record<string, string> = { ...TEXTS, 标记多: TEXTS.标记多.replace(/^# .*\n/, "") };
  const shows = (d: Device, text: string) => until(async () => flat((await d.slides()).join("")) === want(text), 8_000);
  for (const [name, text] of Object.entries(all)) await step(`paste of ${name}`, "ann", "zh", phone, async (d) => {
    await d.go(`/slides/${await seed(`p${Object.keys(all).indexOf(name)}`)}`);
    await d.copy(text); await d.write(); await d.paste();
    check(`${name}: every character is shown`, await shows(d, text), await d.slides());
    note(`${name}: numbers in the box`, (await d.box.inputValue()).match(/&#?\w+;/g) ?? []);
  });
  await step("signs", "ann", "zh", phone, async (d) => {
    const id = await seed("signs");
    await d.go(`/slides/${id}`);
    await d.copy(SIGNS); await d.write(); await d.paste();
    check("every character is shown", await shows(d, SIGNS), await d.slides());
    check("the box has no more signs than it takes", await d.box.inputValue() === IN_THE_BOX, await d.box.inputValue());
    await d.shot("signs-box");
    await d.page.waitForTimeout(1_200);
    await d.page.keyboard.type(" 改过");
    check("it can be changed in the box", await shows(d, `${SIGNS} 改过`) && await until(async () => await saved(id) === `${IN_THE_BOX} 改过\n`), [await d.box.inputValue(), await saved(id)]);
    const way = async (name: string, keys: string) => { if (phone) await d.tools.getByRole("button", { name, exact: true }).click(); else await d.page.keyboard.press(keys); };
    await way(d.w.undo, "Control+z");
    check("undo takes back the change", await until(async () => await d.box.inputValue() === IN_THE_BOX) && await shows(d, SIGNS), await d.box.inputValue());
    await way(d.w.undo, "Control+z");
    check("and then the paste", await until(async () => await d.box.inputValue() === "" && await saved(id) === ""), await d.box.inputValue());
    await way(d.w.redo, "Control+Shift+z"); await way(d.w.redo, "Control+Shift+z");
    check("redo brings both back", await until(async () => await saved(id) === `${IN_THE_BOX} 改过\n`) && await shows(d, `${SIGNS} 改过`), [await d.box.inputValue(), await saved(id)]);
    await d.closeTools();
    await d.page.locator("header").getByRole("button", { name: d.w.publish, exact: true }).click();
    await d.page.locator("dialog[open]").getByRole("button", { name: d.w.publish, exact: true }).click();
    const link = async () => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];
    check("it can be published", await until(async () => !!await link()));
    const guest = await browser.newContext(d.screen), reader = await guest.newPage();
    await reader.goto(`${SITE}/p/${(await link()).slug}`, { waitUntil: "load" });
    let text = "";
    const read = async () => (text = flat((await Promise.all(reader.frames().map((f: any) => f.evaluate(() => [...document.querySelectorAll(".slide")].map((s) => (s as HTMLElement).innerText).join("")).catch(() => "")))).join(""))) === want(`${SIGNS} 改过`);
    check("the public page shows every character", await until(read), text);
    await d.shot("signs-public", reader);
    await guest.close();
  });
}

/** Lines as they stand in the slides, how they stand there once they were typed in, and what everybody sees. The last ones have a real mark in them. */
const LINES: { source: string; typed?: string; seen: string; mark?: string; studio?: string }[] = [
  { source: "普通一行 10*20 cm", seen: "普通一行 10*20 cm", typed: "普通一行 10\\*20 cm" },
  { source: "&#91;[待补充: 名字]]", typed: "&#91;\\[待补充: 名字\\]\\]", seen: "[[待补充: 名字]]" },
  { source: "&#123;{src: 表.xlsx}}", seen: "{{src: 表.xlsx}}" },
  { source: "&#123;{v:total}}", seen: "{{v:total}}" },
  { source: "&#123;{chart: a}}", seen: "{{chart: a}}" },
  { source: "<\\!-- .class: cover -->", seen: "<!-- .class: cover -->" },
  { source: "<\\!-- 注释 -->", seen: "<!-- 注释 -->" },
  // the brackets keep what is typed behind the address out of the link, as on main
  { source: "https://example.com/?a=1&amp;amp;b=2", typed: "<https://example.com/?a=1&amp;amp;b=2>", seen: "https://example.com/?a=1&amp;b=2" },
];
const REAL: { source: string; mark: string; name: string }[] = [
  { source: "负责人 [[待补充: 名字]] 来定", mark: "[[待补充: 名字]]", name: "wd-todo" },
  { source: "见 {{src: 表.xlsx}} 第二行", mark: "{{src: 表.xlsx}}", name: "wd-src" },
  { source: "共 {{v:total}} 件", mark: "{{v:total}}", name: "wd-v" },
];
async function edits(phone: boolean) {
  for (const view of ["网页", "放映"]) await step(`typed in the preview, ${view}`, "ann", "zh", phone, async (d) => {
    const id = await seed(`edit-${view === "网页" ? "web" : "present"}`, { markdown: `${LINES.map((l) => l.source).join("\n\n")}\n\n---\n\n${REAL.map((l) => l.source).join("\n\n")}\n\n{{chart:a}}\n` });
    const value = (key: string, n: number) => ({ deckId: id, key, data: { key, label: key, value: n, unit: "", source: null, edited: null } });
    await db.insert(deckValues).values([value("total", 45), value("x", 3), value("y", 5)]);
    await db.insert(deckCharts).values({ deckId: id, key: "a", data: { key: "a", type: "bar", title: "图", categories: ["甲", "乙"], series: [{ name: "数", valueKeys: ["x", "y"] }] } });
    const f = d.page.frameLocator('iframe[title="preview"]');
    const inside = (code: string) => d.page.evaluate(`(() => { const d = document.querySelector('iframe[title="preview"]')?.contentDocument; return d ? (${code}) : null; })()`) as Promise<any>;
    const marks = () => inside(`["wd-todo", "wd-src", "wd-v", "wd-chart"].map((n) => d.querySelectorAll(".slide ." + n).length).join()`);
    let first = LINES.map((l) => l.source), second = REAL.map((l) => l.source);
    const all = () => `${first.join("\n\n")}\n\n---\n\n${second.join("\n\n")}\n\n{{chart:a}}\n`;
    const type = async (slide: number, n: number, text: string) => {
      const block = f.locator("section.slide").nth(slide).locator("[data-wd-at]").nth(n);
      // Firefox: a click just as a new page takes the place of the old one goes to the frame; a person who sees no caret clicks again
      for (let tries = 0; ; tries++) {
        await block.scrollIntoViewIfNeeded();
        await (phone && engine !== "firefox" ? block.tap() : block.click());
        if (await until(() => inside("!!d.activeElement?.isContentEditable"), 700)) break;
        note("clicked again", `${view} ${slide} ${n}`);
        if (tries > 2) throw new Error("no caret in the line");
      }
      await d.page.keyboard.press("End");
      await d.page.keyboard.type(text);
    };
    const leave = () => inside("d.activeElement?.blur()");
    for (let round = 1; round <= 3; round++) {
      await d.go(`/slides/${id}`);
      await d.page.getByRole("group", { name: "预览模式" }).getByRole("button", { name: view, exact: true }).click();
      await f.locator("section.slide").first().waitFor({ state: "attached" });
      await d.page.waitForTimeout(700);
      const was = await marks();
      if (round === 1) check(`${view}: the marks that are there are marks`, was === "1,1,1,1", was);
      for (const [n, l] of LINES.entries()) { await type(0, n, "改"); first[n] = `${round === 1 ? l.typed ?? l.source : first[n]}改`; }
      check(`${view}: round ${round}, words behind each line are saved, and nothing else changes`, await until(async () => await saved(id) === all(), 6_000), [await saved(id), all()]);
      await leave();
      if (round === 1) await d.shot(`edit-${view === "网页" ? "web" : "present"}`);
      if (view === "放映") await d.page.keyboard.press("PageDown").catch(() => {});
      if (view === "放映" && !(await until(() => f.locator("section.slide").nth(1).locator("[data-wd-at]").first().isVisible(), 1_500))) {
        if (phone) await d.page.locator("header").getByRole("button", { name: "页面", exact: true }).click();
        await d.page.locator("nav button").nth(1).click();
        await d.page.waitForTimeout(700);
      }
      for (const n of REAL.keys()) { await type(1, n, "改"); second[n] += "改"; }
      if (round === 3) { await type(1, 1, " {{src: 乙.pdf}}"); second[1] += " &#123;{src: 乙.pdf}}"; }
      check(`${view}: round ${round}, words beside a real mark are saved, and the mark is letter for letter`, await until(async () => await saved(id) === all(), 6_000), [await saved(id), all()]);
      check(`${view}: round ${round}, no mark was made and none is gone`, await marks() === was, await marks());
      check(`${view}: round ${round}, the preview shows every word`, await until(async () => { const seen = flat(String(await inside(`[...d.querySelectorAll(".slide")].map((s) => s.textContent).join("")`)).replace(/\u200b/g, "")); return LINES.every((l) => seen.includes(flat(l.seen + "改".repeat(round)))); }), await d.slides());
      check(`${view}: nothing can be typed in a chart`, await inside(`!d.querySelector(".wd-chart")?.closest("[data-wd-at]")`));
      if (round === 3) await d.shot(`marks-${view === "网页" ? "web" : "present"}`);
      await leave();
    }
    await d.page.locator("header").getByRole("button", { name: d.w.publish, exact: true }).click();
    await d.page.locator("dialog[open]").getByRole("button", { name: d.w.publish, exact: true }).click();
    // facts that are still to be filled in are asked about first
    const anyway = d.page.locator("dialog[open]").getByRole("button", { name: /仍然|继续|仍要/ });
    const link = async () => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];
    await until(async () => { if (await link()) return true; if (await anyway.count()) await anyway.first().click().catch(() => {}); return false; });
    if (!await link()) { check("it can be published", false, await d.page.locator("dialog[open]").innerText().catch(() => "")); return; }
    const guest = await browser.newContext(d.screen), reader = await guest.newPage();
    await reader.goto(`${SITE}/p/${(await link()).slug}`, { waitUntil: "load" });
    let text = "";
    const wanted = [...LINES.map((l) => `${l.seen}改改改`), "见表.xlsx第二行改改改{{src: 乙.pdf}}", "共45件改改改"].map(flat);
    const read = async () => { text = flat((await Promise.all(reader.frames().map((x: any) => x.evaluate(() => [...document.querySelectorAll(".slide")].map((s) => (s as HTMLElement).textContent).join("")).catch(() => "")))).join("")); return wanted.every((w) => text.includes(w)); };
    check(`${view}: the public page shows every word`, await until(read), [wanted.filter((w) => !text.includes(w)), text]);
    const made = async (name: string) => (await Promise.all(reader.frames().map((x: any) => x.evaluate((n: string) => document.querySelectorAll(`.slide .${n}`).length, name).catch(() => 0)))).reduce((a: number, b: number) => a + b, 0);
    check(`${view}: and only the real marks as marks`, await made("wd-src") === 1 && await made("wd-chart") === 1 && await made("wd-todo") === 1, [await made("wd-src"), await made("wd-chart"), await made("wd-todo")]);
    await d.shot(`edit-public-${view === "网页" ? "web" : "present"}`, reader);
    await guest.close();
  });
  for (const how of ["x", "c"]) await step(`a slide is taken with Ctrl+${how} and put on a new one`, "ann", "zh", phone, async (d) => {
    const id = await seed(`take-${how}`, { markdown: "甲\n" });
    await d.go(`/slides/${id}?tab=text`);
    await d.openTools();
    const more = d.tools.getByRole("button", { name: d.w.more, exact: true });
    await caretAt(d, 1);
    await d.copy(SIGNS); await caretAt(d, 1); await more.click(); await d.paste();
    check("the paste keeps its signs", await until(async () => await saved(id) === `甲\n\n---\n\n${IN_THE_BOX}\n`), await saved(id));
    await d.go(`/slides/${id}?tab=text`);
    await d.openTools();
    // the second slide alone in the box
    if (phone) { await d.closeTools(); await d.page.locator("header").getByRole("button", { name: "页面", exact: true }).click(); }
    await d.page.locator("nav button").nth(1).click();
    await d.openTools();
    check("the box has that slide", await until(async () => await d.box.inputValue() === IN_THE_BOX), await d.box.inputValue());
    await d.box.evaluate((e: HTMLTextAreaElement) => { e.focus(); e.select(); });
    await d.page.keyboard.press(`Control+${how}`);
    if (how === "x") check("it is cut", await until(async () => await d.box.inputValue() === ""), await d.box.inputValue());
    else await caretAt(d, IN_THE_BOX.length);
    if (how === "c") await more.click();
    await d.paste();
    const want2 = how === "x" ? `甲\n\n---\n\n${IN_THE_BOX}\n` : `甲\n\n---\n\n${IN_THE_BOX}\n\n---\n\n${IN_THE_BOX}\n`;
    check("it is on the new slide as it was", await until(async () => await saved(id) === want2 && (await d.box.inputValue()).includes(IN_THE_BOX)), await saved(id));
    check("and the preview shows no more signs", await until(async () => { const s = await d.slides(); return s.length === (how === "x" ? 2 : 3) && s.slice(1).every((x) => flat(x) === want(SIGNS)); }, 6_000), await d.slides());
    await d.shot(`taken-${how}`);
  });
}

/** Text from elsewhere pasted where there are words already: the box, the preview, what is saved, undo, the public page. */
async function places(phone: boolean) {
  const REPORT = "价格*不含税，运费*另计\n型号 <b>，交期 30~45 天\n1. 规格 10*20*30 cm", IS = "价格*不含税，运费\\*另计\n\n型号 \\<b>，交期 30~45 天\n\n1\\. 规格 10*20*30 cm";
  const seen = (d: Device, text: string) => until(async () => flat((await d.slides()).join("")) === flat(text), 8_000);
  const way = async (d: Device, name: string, keys: string) => { if (phone) await d.tools.getByRole("button", { name, exact: true }).click(); else await d.page.keyboard.press(keys); };
  const caret = (d: Device) => d.box.evaluate((e: HTMLTextAreaElement) => [e.selectionStart, e.selectionEnd, document.activeElement === e]);
  /** Copying takes the caret out of the box; it is put back to where it was. */
  const put = async (d: Device, text: string, from: number, to = from) => {
    await d.copy(text);
    await d.box.evaluate((e: HTMLTextAreaElement, [a, b]: number[]) => { e.focus(); e.setSelectionRange(a, b); }, [from, to]);
    await d.paste();
  };
  const isSaved = (d: Device, id: string, text: string) => until(async () => (await saved(id)).trim() === text.trim());
  const publicPage = async (d: Device, id: string, text: string, shot: string) => {
    await d.closeTools();
    await d.page.locator("header").getByRole("button", { name: d.w.publish, exact: true }).click();
    await d.page.locator("dialog[open]").getByRole("button", { name: d.w.publish, exact: true }).click();
    const link = async () => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];
    check(`${shot}: it can be published`, await until(async () => !!await link()));
    const guest = await browser.newContext(d.screen), reader = await guest.newPage();
    await reader.goto(`${SITE}/p/${(await link()).slug}`, { waitUntil: "load" });
    let now = "";
    const read = async () => (now = flat((await Promise.all(reader.frames().map((f: any) => f.evaluate(() => [...document.querySelectorAll(".slide")].map((s) => (s as HTMLElement).innerText).join("")).catch(() => "")))).join(""))) === flat(text);
    check(`${shot}: the public page shows every character`, await until(read), now);
    await d.shot(`${shot}-public`, reader);
    await guest.close();
  };
  await step("behind a title", "ann", "zh", phone, async (d) => {
    const id = await seed("title");
    await d.go(`/slides/${id}`);
    await d.copy(REPORT); await d.write();
    await d.page.keyboard.type("报价清单"); await d.page.keyboard.press("Enter");
    const all = `报价清单\n\n${IS}`;
    await d.page.waitForTimeout(1_200);
    // what the box hears when another window comes in front, to copy from
    await d.box.evaluate((e: Element) => { e.dispatchEvent(new FocusEvent("blur")); e.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    await d.page.waitForTimeout(300);
    check("behind a title: the new line is still there", await d.box.inputValue() === "报价清单\n", await d.box.inputValue());
    await d.paste();
    check("behind a title: every character is shown", await seen(d, `报价清单${REPORT}`), await d.slides());
    check("behind a title: the box", await d.box.inputValue() === all, await d.box.inputValue());
    check("behind a title: the caret is behind the paste", JSON.stringify(await caret(d)) === JSON.stringify([all.length, all.length, true]), await caret(d));
    check("behind a title: it is saved", await isSaved(d, id, all), await saved(id));
    await d.shot("title-box");
    await way(d, d.w.undo, "Control+z");
    check("behind a title: one undo takes back the paste and no more", await until(async () => await d.box.inputValue() === "报价清单\n") && await seen(d, "报价清单"), await d.box.inputValue());
    await way(d, d.w.redo, "Control+Shift+z");
    check("behind a title: redo brings it back", await until(async () => await d.box.inputValue() === all) && await isSaved(d, id, all), [await d.box.inputValue(), await saved(id)]);
    await publicPage(d, id, `报价清单${REPORT}`, "title");
  });
  await step("over everything", "ann", "zh", phone, async (d) => {
    const id = await seed("over");
    await d.go(`/slides/${id}`); await d.write();
    await d.page.keyboard.type("旧报价");
    await d.page.waitForTimeout(1_200);
    await d.copy(REPORT);
    await caretAt(d, 0);
    await d.page.keyboard.press("Control+a");
    await d.paste();
    check("over everything: only the new text is there, every character", await seen(d, REPORT) && await d.box.inputValue() === IS && await isSaved(d, id, IS), [await d.box.inputValue(), await d.slides(), await saved(id)]);
    await way(d, d.w.undo, "Control+z");
    check("over everything: one undo brings the old text back", await until(async () => await d.box.inputValue() === "旧报价") && await seen(d, "旧报价"), await d.box.inputValue());
    await way(d, d.w.redo, "Control+Shift+z");
    check("over everything: redo", await until(async () => await d.box.inputValue() === IS) && await isSaved(d, id, IS), await d.box.inputValue());
    await publicPage(d, id, REPORT, "over");
  });
  await step("into what is there", "ann", "zh", phone, async (d) => {
    let box = "一个 * 在行中间\n\n- 甲\n- 丁\n\n| 名称 | 尺寸 |\n|---|---|\n| 牌子 | 大 |\n| 帽子 | 小 |\n\n**粗体** 和 [[待补充: 名字]]";
    const id = await seed("into", { markdown: `${box}\n` });
    await d.go(`/slides/${id}?tab=text`); await d.openTools();
    check("into: the box has the slide", await until(async () => await d.box.inputValue() === box), await d.box.inputValue());
    const count = () => Promise.all(d.page.frames().slice(1).map((f: any) => f.evaluate(() => ["li", "tr", "td", "strong", ".wd-todo"].map((n) => document.querySelectorAll(`.slide ${n}`).length).join()).catch(() => ""))).then((all) => all.join(""));
    let all = "一个 * 在行中间甲丁名称尺寸牌子大帽子小粗体和名字";
    await until(async () => (await count()).startsWith("2,3,4,1,"));
    const was = await count(), start = flat((await d.slides()).join(""));
    note("what the marks look like in the preview", start);
    all = start;
    for (const [name, behind, text, is, after, shown] of [
      ["a line", "一个 * 在", "10*20 cm 的", "10*20 cm 的", "一个*在", "10*20cm的"],
      ["an item", "- 甲", "- <b>乙", "- \\<b>乙", "甲", "-<b>乙"],
      ["a cell", "| 大", "，60*40\n*含*边|框", "，60*40<br>*含\\*边\\|框", "牌子大", "，60*40*含*边|框"],
    ] as const) {
      const at = box.indexOf(behind) + behind.length;
      await put(d, text, at);
      const now = box.slice(0, at) + is + box.slice(at);
      all = all.replace(after, () => after + shown);
      check(`into ${name}: every character is shown and the rest is as it was`, await seen(d, all), [await d.slides(), all]);
      check(`into ${name}: the box, the caret and what is saved`, await d.box.inputValue() === now && (await caret(d))[0] === at + is.length && await isSaved(d, id, now), [await d.box.inputValue(), now, await caret(d)]);
      check(`into ${name}: items, rows, bold words and marks are the same`, await count() === was, [await count(), was]);
      if (name === "a line") {
        await way(d, d.w.undo, "Control+z");
        check(`into ${name}: undo`, await until(async () => await d.box.inputValue() === box), await d.box.inputValue());
        await way(d, d.w.redo, "Control+Shift+z");
        check(`into ${name}: redo`, await until(async () => await d.box.inputValue() === now), await d.box.inputValue());
      }
      box = now;
      await d.page.waitForTimeout(1_200);
    }
    await d.shot("into-box");
    await d.closeTools(); await d.shot("into-preview"); await d.openTools();
    const gone = box.indexOf("\n\n**粗体**");
    await d.box.evaluate((e: HTMLTextAreaElement, a: number) => { e.focus(); e.setSelectionRange(a, e.value.length); }, gone);
    await d.page.keyboard.press("Delete");
    await isSaved(d, id, box.slice(0, gone));
    await publicPage(d, id, all.slice(0, all.indexOf("粗体")), "into");
  });
}

if (size.startsWith("place")) await places(size.endsWith("phone")); else if (size.startsWith("edit")) await edits(size.endsWith("phone")); else if (size.startsWith("paste")) await pastes(size.endsWith("phone")); else if (size === "more") await more(); else await path(language, size === "phone");
await browser.close();
console.log(`TOTAL ${part}: ran ${ran}, passed ${passed}, broke off ${broke}`);
process.exit(ran && ran === passed && !broke ? 0 : 1);
