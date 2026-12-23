// Temporary: the text box, the page and their undo in three browsers, on a deck of its own for each scenario.
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, deckVersions, members, orgs, publications, users } from "../../apps/web/lib/db/schema";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const browsers = web("playwright-core");
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000";
const PAGES = ["# 第一页标题\n\n正文甲。", "## 第二页标题\n\n正文乙。\n\n后面一段。", "## 第三页标题\n\n正文丙。", "## 第四页标题\n\n正文丁。"];
const text = (pages: string[]) => `${pages.join("\n\n---\n\n")}\n`;
const VIEWS = [["desktop", 1366, 900], ["phone", 390, 844]] as const;
const ENGINES = ["chromium", "firefox", "webkit"] as const;
let ran = 0, passed = 0, expected = 0;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ctx = {
  page: any; id: string; engine: string; check: (what: string, ok: boolean, more?: unknown) => void;
  saved: () => Promise<string>; until: (ok: () => Promise<boolean> | boolean, ms?: number) => Promise<boolean>;
  elsewhere: (change: (s: string) => string) => Promise<void>; hear: () => Promise<void>;
  box: any; show: () => Promise<void>; hide: () => Promise<void>; pick: (n: number) => Promise<void>; end: () => Promise<void>; type: (s: string) => Promise<void>; leave: () => Promise<void>;
  titles: () => Promise<string[]>; frame: any; undo: () => Promise<void>; shot: (what: string) => Promise<void>;
};
/** How many checks each scenario makes, so that one that stops half way is noticed. */
const SCENARIOS: Record<string, { checks: number; markdown?: string; only?: string; run: (c: Ctx) => Promise<void> }> = {
  "1 a new slide typed after ---": { checks: 7, async run({ check, pick, end, type, box, saved, until, leave, page, shot, show }) {
    await pick(2); await end(); await type("\n---\nNew");
    const want = text([PAGES[0], PAGES[1], "New", PAGES[2], PAGES[3]]);
    check("one slide more, not one per letter", await until(async () => (await saved()) === want), await saved());
    check("the box keeps what was typed", (await box.inputValue()).endsWith("后面一段。\n---\nNew"), await box.inputValue());
    check("the caret stands at the end", await box.evaluate((e: any) => e.selectionStart === e.value.length && document.activeElement === e));
    await shot("typed");
    await leave();
    check("left, the box shows the new slide", await until(async () => (await box.inputValue()) === "New"), await box.inputValue());
    check("and it is the selected one", await page.getByLabel("第 3 页").count() > 0);
    await page.reload({ waitUntil: "load" });
    check("a reload shows the same", (await saved()) === want, await saved());
    await pick(2); await show();
    check("the slide before it is as it was", (await box.inputValue()) === PAGES[1], await box.inputValue());
  } },
  "1b --- with blank lines": { checks: 2, async run({ check, pick, end, type, saved, until, box, leave }) {
    await pick(2); await end(); await type("\n\n---\n\n## 新的一页\n\n第一行");
    check("five slides", await until(async () => (await saved()) === text([PAGES[0], PAGES[1], "## 新的一页\n\n第一行", PAGES[2], PAGES[3]])), await saved());
    await leave();
    check("the box shows the fifth", await until(async () => (await box.inputValue()) === "## 新的一页\n\n第一行"), await box.inputValue());
  } },
  "2 marks of a code block": { checks: 8, async run({ check, pick, end, type, saved, until, box, leave, titles, page, shot }) {
    for (const mark of ["```", "~~~"]) {
      await pick(mark === "```" ? 2 : 3); await end(); await type(`\n${mark}\nabc`);
      check(`${mark}: no slide is gone`, await until(async () => (await saved()).includes(`${mark}\nabc`)) && (await titles()).length === 4 && (await saved()).includes(PAGES[3]), await saved());
      check(`${mark}: nothing is put into the box meanwhile`, (await box.inputValue()).endsWith(`${mark}\nabc`), await box.inputValue());
      await leave();
      check(`${mark}: left, the box shows the end that was added`, await until(async () => (await box.inputValue()).endsWith(`${mark}\nabc\n${mark}`)), await box.inputValue());
      if (mark === "```") await shot("closed");
      await end(); await type(`\n${mark}`); await leave(); await page.waitForTimeout(1500);
      check(`${mark}: written once more it adds no block`, (await saved()).split(mark).length === 3, await saved());
    }
  } },
  "3 the box after the AI": { checks: 3, async run({ check, pick, end, type, saved, until, box, page, show, hide, shot }) {
    await pick(2); await end(); await type("甲");
    await until(async () => (await saved()).includes("后面一段。甲"));
    await page.getByRole("button", { name: "AI", exact: true }).first().click().catch(() => {});
    await page.locator('textarea[aria-label^="说一句话"]').fill("写得更好");
    await page.getByRole("button", { name: "发送" }).click();
    check("the AI wrote the slide", await until(async () => (await saved()).includes("revised"), 30_000), await saved());
    await page.waitForTimeout(1500);
    await hide(); await show();
    await page.getByRole("button", { name: "高级", exact: true }).click();
    check("the box shows it", await until(async () => (await box.inputValue()).includes("revised")), await box.inputValue());
    await shot("after-ai");
    await end(); await type("X"); await page.waitForTimeout(1500);
    check("a letter typed goes on from it", (await saved()).includes("revised: 写得更好 -->X"), await saved());
  } },
  "3b the box after the page and after undo": { checks: 6, async run({ check, pick, end, type, saved, until, box, frame, page, hide, show, undo, leave }) {
    await pick(2); await end(); await type("甲"); await leave(); await hide();
    await page.waitForTimeout(1200);
    const p = frame.locator("#slide-2 p").first();
    await p.click(); await page.keyboard.press("End"); await page.keyboard.insertText("【画面加的】");
    check("text typed on the page is saved", await until(async () => (await saved()).includes("【画面加的】")), await saved());
    await show();
    check("the box shows it", await until(async () => (await box.inputValue()).includes("【画面加的】")), await box.inputValue());
    await end(); await type("b");
    check("typing in the box keeps it", await until(async () => { const m = await saved(); return m.includes("【画面加的】") && m.includes("甲b"); }), await saved());
    await leave(); await hide(); await page.waitForTimeout(1200);
    await undo(); await undo();
    await show();
    check("the box shows what undo left", await until(async () => { const v = await box.inputValue(); return !v.includes("【画面加的】") && v.endsWith("甲"); }), await box.inputValue());
    await end(); await page.keyboard.press("Control+z"); await page.keyboard.press("Meta+z"); await page.waitForTimeout(500);
    check("the box's own undo brings back nothing older", !(await box.inputValue()).includes("【画面加的】"), await box.inputValue());
    await end(); await type("c");
    check("typing after undo does not bring it back", await until(async () => (await saved()).includes("甲c")) && !(await saved()).includes("【画面加的】"), await saved());
  } },
  "3c another slide and back": { checks: 2, async run({ check, pick, end, type, box, elsewhere, hear, until, saved }) {
    await pick(2); await end(); await type("甲"); await until(async () => (await saved()).includes("后面一段。甲"));
    await pick(3);
    check("the box shows the other slide", (await box.inputValue()) === PAGES[2], await box.inputValue());
    await elsewhere((s) => s.replace("正文乙。", "正文乙（别处改的）。")); await hear();
    await pick(2);
    check("back again it shows what is there now", await until(async () => (await box.inputValue()).includes("（别处改的）")), await box.inputValue());
  } },
  "4 marks typed on the page": { checks: 10, async run({ check, frame, page, saved, until, titles, shot, hide }) {
    await hide();
    const p = frame.locator("#slide-2 p").first();
    for (const mark of ["---", "~~~", "???"]) {
      await p.click(); await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(mark, { delay: 40 });
      check(`${mark}: saved as text`, await until(async () => (await saved()).includes(`\n${[...mark].map((c) => (mark === "~~~" || c === mark ? `\\${c}` : c)).join("").replace(/^(?!\\)/, "\\")}\n`)), await saved());
      check(`${mark}: shown as typed`, (await p.innerText()).trim() === mark, await p.innerText());
      check(`${mark}: four slides`, (await titles()).length === 4, await titles());
      if (mark === "---") await shot("canvas");
      await frame.locator("#slide-2 h2").first().click(); await page.waitForTimeout(400);
    }
    await page.reload({ waitUntil: "load" });
    check("the same after a reload", await until(async () => (await frame.locator("#slide-2 p").first().innerText()).trim() === "???"));
  } },
  "5 an input method": { checks: 7, async run({ check, pick, end, saved, until, box, page, engine, elsewhere, hear, type }) {
    await pick(2); await end();
    const client = engine === "chromium" ? await page.context().newCDPSession(page) : null;
    const before = await saved();
    /** What the browser does while an input method composes; only Chromium can be told to do it itself. */
    const compose = async (letters: string[], done: string) => {
      if (client) {
        for (const l of letters) await client.send("Input.imeSetComposition", { text: l, selectionStart: l.length, selectionEnd: l.length });
        return async () => { await client.send("Input.insertText", { text: done }); };
      }
      const step = (value: string, last: string, kind: string) => box.evaluate((e: any, [v, l, k]: string[]) => {
        if (k === "start") e.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
        const at = e.selectionStart - l.length;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(e, e.value.slice(0, at) + v + e.value.slice(e.selectionStart));
        e.setSelectionRange(at + v.length, at + v.length);
        e.dispatchEvent(new InputEvent("input", { bubbles: true, data: v, inputType: "insertCompositionText", isComposing: true }));
        if (k === "end") e.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: v }));
      }, [value, last, kind]);
      let last = "";
      for (const [i, l] of letters.entries()) { await step(l, last, i ? "" : "start"); last = l; }
      return () => step(done, last, "end");
    };
    let finish = await compose(["n", "ni", "ni h", "ni hao"], "你好");
    await page.waitForTimeout(1800);
    check("nothing is saved while it composes", (await saved()) === before, await saved());
    check("the letters stay in the box", (await box.inputValue()).endsWith("ni hao"), await box.inputValue());
    await finish();
    check("the word is saved, without the letters", await until(async () => (await saved()).includes("后面一段。你好\n")), await saved());
    check("the caret is after it", await box.evaluate((e: any) => e.selectionStart === e.value.length));
    await page.waitForTimeout(300);
    finish = await compose(["s", "shi", "shi jie"], "世界");
    await elsewhere((s) => s.replace("正文乙。", "正文乙（别处改的）。")); await hear();
    await page.waitForTimeout(2500);
    check("a change from elsewhere does not break it off", (await box.inputValue()).endsWith("shi jie"), await box.inputValue());
    await finish();
    check("both are there afterwards", await until(async () => { const m = await saved(); return m.includes("（别处改的）") && m.includes("你好世界\n"); }), await saved());
    await type("。");
    check("and typing goes on", await until(async () => (await saved()).includes("世界。\n")), await saved());
  } },
  "6 a whole text pasted": { checks: 2, async run({ check, pick, box, page, saved, until, show, engine }) {
    await pick(2); await show(); await box.click(); await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText("## 甲\n\n---\n\n## 乙\n\n```\na\n---\nb\n```\n\n---\n\n## 丙");
    check("each part is a slide", await until(async () => (await saved()) === text([PAGES[0], "## 甲", "## 乙\n\n```\na\n---\nb\n```", "## 丙", PAGES[2], PAGES[3]])), await saved());
    const back = async () => until(async () => (await box.inputValue()) === PAGES[1], 1500);
    let by = "no way";
    for (const [way, press] of [["Control+z", () => page.keyboard.press("Control+z")], ["Meta+z", () => page.keyboard.press("Meta+z")], ["the undo command", () => box.evaluate(() => document.execCommand("undo"))]] as [string, () => Promise<unknown>][]) {
      await press();
      if (await back()) { by = way; break; }
    }
    console.log(`UNDO ${engine}: by ${by}`);
    check("the box's own undo takes it back whole", await until(async () => (await saved()) === text(PAGES)), await saved());
  } },
  "7 while the AI writes for someone else": { checks: 3, async run({ check, pick, end, type, id, saved, until, box, hear, elsewhere, page }) {
    await pick(2); await end(); await type("甲"); await until(async () => (await saved()).includes("后面一段。甲"));
    await db.update(decks).set({ lockedBy: other.id, lockedUntil: new Date(Date.now() + 60_000) }).where(eq(decks.id, id)); // the walk has its own database
    await hear();
    check("the box cannot be typed in", await until(() => box.evaluate((e: any) => e.readOnly)));
    await elsewhere((s) => s.replace("正文乙。", "正文乙（AI 写的）。"));
    await db.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, id));
    check("then it shows what the AI wrote", await until(async () => (await box.inputValue()).includes("（AI 写的）") && !(await box.evaluate((e: any) => e.readOnly)), 20_000), await box.inputValue());
    await end(); await type("乙"); await page.waitForTimeout(1500);
    check("and typing goes on from there", (await saved()).includes("（AI 写的）") && (await saved()).includes("甲乙"), await saved());
  } },
  "8 only opened": { checks: 4, markdown: "# 旧稿\n\n```\n没有关上的代码\n\n---\n\n## 第二页\n\n正文\n\n---\n\n## 第三页\n", async run({ check, id, saved, page, titles, pick, box, leave, show, hide }) {
    const old = await saved();
    const [version] = await db.insert(deckVersions).values({ deckId: id, version: 1, markdown: old, html: '<html data-theme="vault"><title>报价</title></html>', slides: 1, slideTitles: ["旧稿"], note: "publish" } as any).returning();
    const [deck] = await db.select().from(decks).where(eq(decks.id, id));
    await db.insert(publications).values({ deckId: id, orgId: deck.orgId, slug: id.slice(0, 8), versionId: version.id, version: 1 });
    await db.update(decks).set({ currentVersionId: version.id }).where(eq(decks.id, id));
    const posts: string[] = [];
    page.on("request", (r: any) => { if (r.method() === "POST" && r.url().includes("/slides/")) posts.push(r.url()); });
    await page.reload({ waitUntil: "load" }); await page.waitForLoadState("networkidle").catch(() => {});
    check("every slide is there", (await titles()).length === 3, await titles());
    await pick(2); await show(); await box.click(); await leave(); await hide(); await page.waitForTimeout(2500);
    check("nothing is saved", posts.length === 0 && (await saved()) === old, posts);
    check("no word of saving", (await page.locator("header [role=status]").count()) === 0);
    check("the link is not said to be behind", (await page.getByRole("button", { name: "发布更新" }).count()) === 0 && (await page.getByRole("button", { name: "发布设置" }).count()) > 0);
  } },
};
/** Old text the rule changes: for the pictures and page counts before and after. */
const OLD = {
  "not closed": "# 报价\n\n```\n没有关上的代码\n\n---\n\n## 第二页\n\n正文\n\n---\n\n## 第三页\n",
  "one line": "# 报价\n\n```x``` 是一段代码\n\n---\n\n## 第二页\n\n正文\n\n---\n\n## 第三页\n",
  "in a list": "# 报价\n\n- ```\n  代码\n  ```\n\n---\n\n## 第二页\n\n正文\n\n---\n\n## 第三页\n",
  "two kinds": "# 报价\n\n```\na\n~~~\n---\nb\n```\n\n---\n\n## 第二页\n\n正文\n",
};
for (const [what, markdown] of Object.entries(OLD)) SCENARIOS[`9 old text: ${what}`] = { checks: 0, markdown, only: "chromium-desktop", async run({ titles, shot, page }) {
  await page.waitForTimeout(800);
  console.log(`COUNT ${what}: ${(await titles()).length} slides: ${(await titles()).join(" | ")}`);
  await shot(`old-${what.replaceAll(" ", "-")}`);
} };

/** What the studio around the page is told: which element a press, a focus and a click reach. */
const listen = (page: any) => page.evaluate(() => {
  const seen: string[] = (window as any).seen = [];
  for (const kind of ["mousedown", "focusin", "focusout", "mouseup", "click"]) document.addEventListener(kind, (e) => seen.push(`${kind} ${(e.target as Element).tagName}`), true);
});
/** One click from the page into the box: the keys and the caret go there. The page's text is typed key by key, or put in as a whole word the way an input method does. */
for (const how of ["typed", "a whole word"]) SCENARIOS[`3d one click into the box, page text ${how}`] = { checks: 2, async run({ page, pick, box, frame, show, hide, engine, check }) {
  await pick(2); await show(); await box.click(); await box.evaluate((e: any) => e.setSelectionRange(0, 0)); await hide(); await page.waitForTimeout(1200);
  await frame.locator("#slide-2 p").first().click(); await page.keyboard.press("End");
  if (how === "typed") await page.keyboard.type("aa"); else await page.keyboard.insertText("aa");
  await page.waitForTimeout(800);
  await show(); await listen(page); await box.click();
  const caret = await box.evaluate((e: any) => ({ active: document.activeElement?.tagName, at: e.selectionStart, of: e.value.length }));
  await page.keyboard.press("b"); await page.waitForTimeout(400);
  const now = await box.inputValue();
  console.log(`PROBE ${engine} ${page.viewportSize().width} ${how}: ${JSON.stringify({ caret, now, seen: await page.evaluate(() => (window as any).seen) })}`);
  check("the key goes into the box", now.replace("b", "") === "## 第二页标题\n\n正文乙。aa\n\n后面一段。" && now.includes("b") && !now.includes("aab"), now);
  check("the caret is where the click was, below the text", caret.at === caret.of, caret);
} };
/** What must leave the page's caret, selection and composed word alone. */
SCENARIOS["3e nothing but a field takes the keys"] = { checks: 5, async run({ page, pick, box, frame, show, hide, engine, check, saved, until }) {
  await hide(); await pick(2); await page.waitForTimeout(1200);
  const p = frame.locator("#slide-2 p").first();
  const picked = () => p.evaluate((e: any) => { const s = e.ownerDocument.getSelection(); return JSON.stringify([s.toString(), s.anchorOffset, s.focusOffset, e.contains(s.anchorNode)]); });
  const field = () => page.evaluate(() => /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? ""));
  const button = page.getByRole("button", { name: "网页", exact: true }).first();
  await p.click(); await page.keyboard.press("End"); await page.waitForTimeout(200);
  let before = await picked(); await button.click(); await page.waitForTimeout(300);
  check("a button leaves the page's caret", (await picked()) === before && !(await field()), [before, await picked()]);
  await p.click(); await page.keyboard.press("End"); await page.keyboard.press("Shift+ArrowLeft"); await page.keyboard.press("Shift+ArrowLeft"); await page.waitForTimeout(200);
  before = await picked(); await button.click(); await page.waitForTimeout(300);
  check("and the page's selection", before.startsWith('["乙。"') && (await picked()) === before && !(await field()), [before, await picked()]);
  await p.click(); await page.keyboard.press("End"); await page.keyboard.press("Shift+ArrowLeft"); await page.waitForTimeout(200);
  before = await picked();
  const title = await page.locator("header h1").boundingBox();
  await page.mouse.move(title.x + 2, title.y + title.height / 2); await page.mouse.down(); await page.mouse.move(title.x + title.width - 2, title.y + title.height / 2, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(300);
  check("dragging over other text does too", before.startsWith('["。"') && (await picked()) === before && !(await field()), [before, await picked()]);
  // only Chromium can be told to compose
  await p.click(); await page.keyboard.press("End");
  if (engine === "chromium") {
    const client = await page.context().newCDPSession(page);
    for (const l of ["n", "ni"]) await client.send("Input.imeSetComposition", { text: l, selectionStart: l.length, selectionEnd: l.length });
    await page.waitForTimeout(600);
    const during = [await page.evaluate(() => document.activeElement?.tagName), await p.innerText()];
    await client.send("Input.insertText", { text: "你" });
    check("a word composed in the page is whole", during[0] === "IFRAME" && during[1] === "正文乙。ni" && await until(async () => (await saved()).includes("正文乙。你\n")), [during, await saved()]);
  } else {
    await page.keyboard.insertText("你");
    check("a word composed in the page is whole", await until(async () => (await saved()).includes("正文乙。你\n")) && !(await field()), await saved());
  }
  await show();
  const at = await box.boundingBox();
  await page.mouse.move(at.x + 20, at.y + 24); await page.mouse.down(); await page.mouse.move(at.x + 90, at.y + 24, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(300);
  const marked = await box.evaluate((e: any) => e.value.slice(e.selectionStart, e.selectionEnd));
  check("text dragged over in the box stays selected", marked.length > 1 && "## 第二页标题".includes(marked), marked);
} };
/** Undo in a plain text field with no WebDeck near it: what the browser, driven like this, can do at all. */
SCENARIOS["6b undo in a plain field"] = { checks: 0, async run({ page, engine }) {
  for (const way of ["insertText", "typed"]) {
    await page.goto("about:blank"); await page.setContent("<textarea>abc</textarea>");
    const field = page.locator("textarea");
    await field.click(); await page.keyboard.press("ControlOrMeta+a");
    if (way === "typed") await page.keyboard.type("xyz"); else await page.keyboard.insertText("xyz");
    const seen = [await field.inputValue()];
    for (const key of ["Control+z", "Meta+z"]) { await page.keyboard.press(key); seen.push(await field.inputValue()); }
    await field.evaluate(() => document.execCommand("undo")); seen.push(await field.inputValue());
    console.log(`PLAIN ${engine} ${way}: ${seen.join(" > ")}`);
  }
} };

const [user] = await db.insert(users).values({ email: "walk@example.com", name: "甲", lang: "zh" }).returning();
const [other] = await db.insert(users).values({ email: "walk-2@example.com", name: "乙", lang: "zh" }).returning();
const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "walk" }).returning();
await db.insert(members).values([{ orgId: org.id, userId: user.id, role: "admin" }, { orgId: org.id, userId: other.id, role: "admin" }]);
const session = await encode({ token: { sub: user.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });

async function walk(engine: string, browser: any, [view, width, height]: (typeof VIEWS)[number], name: string) {
  const { checks, markdown = text(PAGES), only, run } = SCENARIOS[name];
  const where = `${engine}-${view}`;
  if (only && only !== where) return;
  expected += checks;
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: user.id, kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown }).returning();
  const saved = async () => (await db.select({ m: decks.markdown }).from(decks).where(eq(decks.id, deck.id)))[0].m;
  const until = async (ok: () => Promise<boolean> | boolean, ms = 8_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 120)); } return false; };
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addCookies([{ name: "authjs.session-token", value: session, url: SITE }, { name: "lang", value: "zh", url: SITE }]);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  page.on("dialog", (d: any) => void d.accept().catch(() => {}));
  page.on("pageerror", (e: any) => console.log(`PAGEERROR ${where} ${name}: ${String(e).slice(0, 300)}`));
  const box = page.locator('textarea[aria-label^="第 "]');
  const phone = view === "phone";
  const hide = async () => { if (phone) await page.keyboard.press("Escape"); };
  const show = async () => { if (phone && !(await box.isVisible())) { await hide(); await page.getByRole("button", { name: "工具", exact: true }).first().click(); } };
  const nav = page.locator("nav[aria-label=页面] button");
  const pick = async (n: number) => { await hide(); if (phone) await page.getByRole("button", { name: "页面", exact: true }).first().click(); await nav.nth(n - 1).click(); await hide(); };
  const end = async () => { await show(); await box.click(); await box.evaluate((e: any) => e.setSelectionRange(e.value.length, e.value.length)); };
  const type = async (s: string) => { for (const part of s.split(/(\n)/)) { if (part === "\n") await page.keyboard.press("Enter"); else for (const c of part) await (/[ -~]/.test(c) ? page.keyboard.type(c) : page.keyboard.insertText(c)); await page.waitForTimeout(30); } };
  try {
    await page.goto(`${SITE}/slides/${deck.id}?tab=text`, { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => {});
    await run({
      page, id: deck.id, engine, saved, until, box, show, hide, pick, end, type,
      check: (what, ok, more = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${where} ${name}: ${what}`, ok ? "" : JSON.stringify(more).slice(0, 700)); },
      elsewhere: async (change) => { await db.update(decks).set({ markdown: change(await saved()), updatedAt: new Date() }).where(eq(decks.id, deck.id)); },
      hear: () => page.evaluate(() => { window.dispatchEvent(new Event("focus")); }),
      leave: async () => { await page.locator("span.text-xs", { hasText: /^第 \d+ 页$/ }).first().click(); await page.waitForTimeout(200); },
      titles: () => nav.allTextContents(),
      frame: page.frameLocator('iframe[title="preview"]'),
      undo: async () => { await page.locator("header h1").click(); await page.keyboard.press("Control+z"); await page.waitForTimeout(400); },
      shot: async (what) => { if (engine === "chromium") console.log(`SHOT ${where}-${what} ${(await page.screenshot({ type: "jpeg", quality: 40 })).toString("base64")}`); },
    });
  } catch (e) {
    console.log(`STOPPED ${where} ${name}: ${String((e as Error)?.message ?? e).slice(0, 500)}`);
  } finally { await context.close(); }
}

const names = Object.keys(SCENARIOS).filter((name) => !process.env.WALK_ONLY || new RegExp(process.env.WALK_ONLY).test(name));
// the three browsers side by side, two pages each: more would slow each other down past the waits above
await Promise.all(ENGINES.map(async (engine) => {
  const browser = await browsers[engine].launch();
  const jobs = VIEWS.flatMap((v) => names.filter((name) => !(engine === "webkit" && name.startsWith("6 "))).map((name) => () => walk(engine, browser, v, name)));
  await Promise.all([0, 1].map(async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await job(); }));
  await browser.close();
}));
// WebKit without a window has no undo at all on Linux (6b shows it on a plain field), so its undo is walked in a window
console.log("WebKit in a window:");
try {
  const browser = await browsers.webkit.launch({ headless: false });
  for (const v of VIEWS) for (const name of names.filter((n) => n.startsWith("6"))) await walk("webkit", browser, v, name);
  await browser.close();
} catch (e) { console.log(`STOPPED webkit in a window: ${String(e).slice(0, 600)}`); expected++; }
console.log(`checks: expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(passed === expected ? 0 : 1);
