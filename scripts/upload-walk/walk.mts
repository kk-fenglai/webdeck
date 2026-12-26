// Temporary: fix/upload-status in real browsers, against a production build and a real PostgreSQL. Chromium takes every step, Firefox and
// WebKit those that are not `more`.
//   walk.mts chromium | firefox | webkit desktop | phone zh | en
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { translate, type Lang } from "../../apps/web/lib/i18n/core";
import { add, ago, company, filesOf, hold, loseStored, project, release, specsOf, take, takenAt, type Company } from "./seed.mts";
import { allSeen, BEFORE_LOAD, flat, openTab, until, type Window } from "./tab.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", KNOWLEDGE = "/knowledge", ASKS = "/api/knowledge";
const [engine, view, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone", Lang];
const part = `${engine}-${view}-${lang}`, phone = view === "phone";
const viewport = phone ? { width: 390, height: 844 } : { width: 1366, height: 900 };
const t = (zh: string, more?: Record<string, string | number>) => translate(lang, zh, more);

// The words as they were settled, not taken from the site's own list.
const SAYS = {
  zh: {
    uploading: "上传中…", working: (n: number) => `正在后台抽取产品卡片，还有 ${n} 个文件。 页面会自动更新，不用刷新。`, refused: (n: number) => `正在后台抽取产品卡片，还有 ${n} 个文件。 这个页面不再自动更新，请刷新页面看进度。`, background: "正在后台",
    queued: "排队中", extracting: "抽取中…", stopped: "抽取中断", empty: "没有整理出卡片", done: "已完成", cards: (n: number) => `${n} 张卡片`,
    whyStopped: "好几分钟没有进展，多半是中断了，不会自己继续。请点「重新抽取」。", start: "上传一份产品目录 PDF 或报价 Excel，几分钟后就能在「产品卡片」里看到结果。",
    none: "请先选择文件", emptyFile: "文件是空的", failed: "上传失败", missing: "文件没有上传成功，请重试", unanswered: "没有收到结果，不能确定有没有收到。请刷新页面，资料列表里没有它，再重新上传",
    one: "正在上传。请先不要关闭这个页面。", of: (i: number, n: number) => `正在上传第 ${i} 份，共 ${n} 份。请先不要关闭这个页面，关掉后还没传的不会继续传。`, held: "Ann Lin 正在让 AI 修改",
  },
  en: {
    uploading: "Uploading…", working: (n: number) => `Extracting product cards in the background. Files left: ${n}. This page updates by itself.`, refused: (n: number) => `Extracting product cards in the background. Files left: ${n}. This page no longer updates by itself. Refresh it to see progress.`, background: "in the background",
    queued: "Queued", extracting: "Extracting…", stopped: "Interrupted", empty: "No cards found", done: "Done", cards: (n: number) => `${n} cards`,
    whyStopped: 'Nothing has happened for several minutes, so it was probably cut off and will not go on by itself. Click "Re-extract".', start: 'Upload a product catalogue in PDF or a price list in Excel. After a few minutes the result is under "Product cards".',
    none: "Choose a file first", emptyFile: "The file is empty", failed: "Upload failed", missing: "The file did not arrive. Please try again", unanswered: "We didn't hear back, so we can't tell whether this file arrived. Refresh the page, and upload it again only if it isn't in the list",
    one: "Uploading. Keep this page open.", of: (i: number, n: number) => `Uploading file ${i} of ${n}. Keep this page open. If you close it, files not sent yet won't be uploaded.`, held: "Ann Lin is having the AI edit this page",
  },
}[lang];

let steps = 0, expected = 0, ran = 0, passed = 0;
type Check = (what: string, ok: boolean, more?: unknown) => void;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const note = (what: string) => console.log(`note ${part}: ${what}`);
/** `checks` parts of the walk, in a company of their own; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = async (name: string, checks: number, run: (check: Check, c: Company) => Promise<void>) => {
  const n = ++steps;
  expected += checks;
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
  try { await run(check, await company(`${part}-${n}`, lang)); } catch (e) {
    console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900));
    for (const [i, w] of open.entries()) await shot(`broke-${n}-${i}`, w).catch(() => {});
  }
  for (const w of open.splice(0)) await w.context.close().catch(() => {});
  if (mine !== checks) console.log(`FAIL ${part}: ${name}: ${checks} checks expected, ${mine} ran`);
};
const more = async (...args: Parameters<typeof step>) => { if (engine === "chromium") await step(...args); };
const shot = async (name: string, w: Window) => {
  const data: Buffer = await w.page.screenshot({ type: "jpeg", quality: 40 });
  appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
};
const seen = async (check: Check, what: string, line: any) => { const s = await allSeen(line); check(`all of it can be seen: ${what}`, s.ok, s.why); };

const browser = await web("playwright-core")[engine].launch();
const open: Window[] = [];
/** A browser session of this person's, or of nobody's; closed at the end of the step. */
async function device(who: string | null) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Shanghai", locale: lang === "en" ? "en-GB" : "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.addInitScript(BEFORE_LOAD);
  await context.route((u: URL) => u.origin !== SITE, (route: any) => route.abort());
  const session = who && await encode({ token: { sub: who }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], ...(session ? [[COOKIE, session]] : [])].map(([name, value]) => ({ name, value, url: SITE })));
  return tab(context);
}
async function tab(context: any) {
  const w = await openTab(context, { site: SITE, lang, phone, note });
  open.push(w);
  return w;
}
async function knowledge(who: string) {
  const w = await device(who);
  await w.go(KNOWLEDGE);
  return w;
}

const csv = (name: string, text = "Model,Price\nK-200,1180\nK-300,1290\n") => ({ name, text });
const gone = (w: Window) => until(async () => await w.progress.count() === 0);
const working = (w: Window, n: number) => until(async () => await w.progress.count() === 1 && flat(await w.progress.innerText()) === SAYS.working(n));
const formSays = (w: Window, ...lines: string[]) => until(async () => await w.upload.says.count() === 1 && same((await w.upload.says.locator("div").allInnerTexts()).map(flat), lines), 10_000);
const isSending = (w: Window, line: string) => until(async () => await w.upload.sending.count() === 1 && flat(await w.upload.sending.innerText()) === line);
const names = async (c: Company) => (await filesOf(c)).map((f) => f.name);
const allRead = (c: Company) => until(async () => (await filesOf(c)).every((f) => f.status === "ready"));

/** Someone of another company whose file is never done: while their page asks `times` more, every page that asks would have asked too. */
let others = 0;
async function whileAnotherAsks(times: number) {
  const c = await company(`${part}-other-${++others}`, lang);
  await add(c, "theirs.csv", "extracting", 0, 0);
  const w = await knowledge(c.ann);
  if (!await until(() => w.asked(ASKS) >= times, 40_000)) throw new Error(`the other page asked only ${w.asked(ASKS)} times`);
  await w.context.close();
  open.splice(open.indexOf(w), 1);
}

await step("one price list, from the click to the last card", 16, async (check, c) => {
  const w = await knowledge(c.ann), go: { on: () => void } = { on: () => {} }, held = new Promise<void>((r) => { go.on = r; });
  await seen(check, "how to start, while there are no files", w.page.getByText(SAYS.start, { exact: true }));
  await hold(c.id);
  await w.page.route(/\/api\/uploads$/, async (route: any) => { await held; await route.continue(); });
  await w.upload.send(csv("prices.csv"));
  const during = await until(async () => flat(await w.upload.button.innerText()) === SAYS.uploading);
  check("the button says that it is uploading, and cannot be clicked, while the file is on its way", during && await w.upload.button.isDisabled(), await w.upload.button.innerText());
  check("below it the page asks to be kept open", await isSending(w, SAYS.one), await w.upload.form.innerText());
  await seen(check, "that request to keep the page open", w.upload.sending);
  go.on();
  check("then the button is back and the file is no longer chosen, though it is still being read", await w.upload.ready() && flat(await w.upload.chosen.innerText()) === t("未选择文件") && (await filesOf(c))[0]?.status !== "ready", [await w.upload.button.innerText(), await w.upload.chosen.innerText()]);
  check("the page says that one file is left, and the row that it is being read", await working(w, 1) && await w.stageIs("prices.csv", SAYS.extracting), await w.text());
  await seen(check, "the note above", w.progress);
  await shot("working", w);
  await release(c.id);
  check("the note goes by itself, and the row says how many cards there are", await gone(w) && await w.stageIs("prices.csv", SAYS.done) && flat(await w.row("prices.csv").innerText()).includes(SAYS.cards(2)), await w.text());
  check("all in the document that was opened, at the same address", await w.here() && w.at() === KNOWLEDGE, w.at());
  await shot("done", w);

  await w.upload.button.click();
  check("a second click asks for a file", await formSays(w, SAYS.none), await w.upload.form.innerText());
  await seen(check, "that request", w.upload.says);
  check("and adds none", same(await names(c), ["prices.csv"]) && await w.page.locator("ul.divide-y > li").count() === 1, await names(c));
  await w.go(`${KNOWLEDGE}?queued=1`);
  check("an old address with ?queued=1 does not claim that something is being read", await w.stageIs("prices.csv", SAYS.done) && !(await w.text()).includes(SAYS.background), await w.text());

  await w.upload.send(csv("no-models.csv", "Colour,Weight\nblue,300 g\n"));
  const reason = t("没有找到产品表头。表头要有一列写「型号」「产品型号」「货号」「Model」或「SKU」，旁边至少还有一列，例如品名或价格。「适用型号」这样的列不算。改好后请重新上传。");
  check("a table without models is not called done", await w.stageIs("no-models.csv", SAYS.empty) && !flat(await w.row("no-models.csv").innerText()).includes(SAYS.done), await w.text());
  check("and why is said once", (await w.text()).split(flat(reason)).length === 2, await w.row("no-models.csv").innerText());
  await seen(check, "that there are no cards", w.stage("no-models.csv"));
  await shot("no-cards", w);
});

await step("an empty file", 3, async (check, c) => {
  const w = await knowledge(c.ann), line = `empty.csv · ${SAYS.emptyFile}`;
  await w.upload.send(csv("empty.csv", ""));
  check("is named with the reason, and the button works again", await formSays(w, line) && await w.upload.ready() && same(await names(c), []), await w.upload.form.innerText());
  await w.upload.send(csv("empty.csv", ""), csv("prices.csv"));
  check("beside a good one, it is named and the good one is read", await w.stageIs("prices.csv", SAYS.done) && await formSays(w, line) && await w.upload.ready() && same(await names(c), ["prices.csv"]), [await w.text(), await names(c)]);
  await seen(check, "which file was empty", w.upload.says);
  await shot("empty-file", w);
});

await more("an upload that goes wrong", 7, async (check, c) => {
  const w = await knowledge(c.ann);
  await w.context.setOffline(true);
  await w.upload.send(csv("prices.csv"));
  check("without a connection, the button works again and the file is named", await formSays(w, `prices.csv · ${SAYS.failed}`) && await w.upload.ready() && same(await names(c), []), await w.upload.form.innerText());
  await w.context.setOffline(false);
  await w.upload.button.click();
  check("the file is still chosen, so another click sends it", await w.stageIs("prices.csv", SAYS.done) && same(await names(c), ["prices.csv"]), await w.text());

  const isAction = (u: URL) => u.pathname === ASKS;
  await w.page.route(isAction, (route: any) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await w.upload.send(csv("second.csv"));
  check("when the answer is lost, the button works again and the form says what to do", await formSays(w, `second.csv · ${SAYS.unanswered}`) && await w.upload.ready(), await w.upload.form.innerText());
  await seen(check, "that the answer was lost", w.upload.says);
  await shot("unanswered", w);
  await w.page.unrouteAll({ behavior: "wait" });

  await w.page.route(isAction, async (route: any) => { if (route.request().method() === "POST") await loseStored(c); await route.fallback(); });
  await w.upload.send(csv("third.csv"));
  check("a file that is not in storage is named", await formSays(w, `third.csv · ${SAYS.missing}`) && await w.upload.ready(), await w.upload.form.innerText());
  await seen(check, "which file did not arrive", w.upload.says);
  check("and neither of the two is in the list", same(await names(c), ["prices.csv"]), await names(c));
});

await step("a tab in the background", 4, async (check, c) => {
  const w = await knowledge(c.ann);
  await hold(c.id);
  await w.upload.send(csv("prices.csv"));
  await working(w, 1);
  await until(async () => await w.stageIs("prices.csv", SAYS.extracting, 0));
  await w.away(true, ASKS);
  const left = w.asked(ASKS);
  await whileAnotherAsks(3);
  check("asks nothing while another page asks three times", w.asked(ASKS) === left, [left, w.asked(ASKS)]);
  const answer = w.page.waitForResponse((r: any) => new URL(r.url()).pathname === ASKS);
  check("asks once, at once, when it is looked at again", await w.away(false, ASKS) === 1);
  // that answer has to be in before the file is let go, or it already tells how it ended
  await (await answer).finished();
  await w.away(true, ASKS);
  await release(c.id);
  await allRead(c);
  const still = flat(await w.stage("prices.csv").innerText()) === SAYS.extracting;
  await w.away(false, ASKS);
  check("shows what ended meanwhile when it is looked at again", still && await w.stageIs("prices.csv", SAYS.done, 10_000) && await gone(w), [still, await w.text()]);
  const after = w.asked(ASKS);
  await whileAnotherAsks(3);
  check("and asks nothing more once all is read", w.asked(ASKS) === after, [after, w.asked(ASKS)]);
});

await more("typing while a file is read", 2, async (check, c) => {
  const w = await knowledge(c.ann), url = w.page.locator("input[name=url]");
  await hold(c.id);
  await w.upload.send(csv("prices.csv"));
  await working(w, 1);
  await url.click();
  await w.page.keyboard.type("https://www.example.com/");
  await release(c.id);
  check("what is typed is still there when the page has updated", await w.stageIs("prices.csv", SAYS.done) && await gone(w) && await url.inputValue() === "https://www.example.com/", await url.inputValue());
  await w.page.keyboard.type("products");
  check("and typing goes on in the same place", await url.inputValue() === "https://www.example.com/products", await url.inputValue());
});

await step("an extraction that was cut off", 4, async (check, c) => {
  await add(c, "cut.csv", "extracting", 10, 10);
  const w = await knowledge(c.ann), why = w.row("cut.csv").getByText(SAYS.whyStopped, { exact: true });
  check("says so and what to do, and the page does not claim to be working", await w.stageIs("cut.csv", SAYS.stopped) && await why.count() === 1 && await w.progress.count() === 0, await w.text());
  await seen(check, "why it stopped and what to do", why);
  await shot("cut-off", w);
  await hold(c.id);
  await w.again("cut.csv").click();
  check("a click on extracting again shows it on its way", await working(w, 1) && await w.stageIs("cut.csv", SAYS.extracting), await w.text());
  await release(c.id);
  check("and done by itself", await w.stageIs("cut.csv", SAYS.done) && await gone(w) && await w.here(), await w.text());
});

await more("the other ways to start an extraction", 7, async (check, c) => {
  const w = await knowledge(c.ann);
  /** `start` sets off the extraction of `name`; the page has to show it on its way and then done, by itself and without ?queued=. */
  const follows = async (what: string, name: string, start: () => Promise<void>) => {
    await hold(c.id);
    await start();
    check(`${what}: the page shows it on its way, without ?queued=`, await working(w, 1) && await w.stageIs(name, SAYS.extracting) && w.at() === KNOWLEDGE, [w.at(), await w.text()]);
    await release(c.id);
    check(`${what}: and done, in the same document`, await w.stageIs(name, SAYS.done) && await gone(w) && await w.here() && w.at() === KNOWLEDGE, [w.at(), await w.text()]);
  };
  await follows("a web page", "K-Series catalogue", async () => {
    await w.page.locator("input[name=url]").fill(process.env.CATALOGUE!);
    await w.page.getByRole("button", { name: t("抓取"), exact: true }).click();
  });
  await follows("extracting again", "K-Series catalogue", () => w.again("K-Series catalogue").click());
  await w.upload.send(csv("costs.csv", "Model,Price,Cost\nK-400,1180,640\n"));
  await w.stageIs("costs.csv", SAYS.done);
  const before = await specsOf(c);
  await follows("a column added back", "costs.csv", () => w.row("costs.csv").getByRole("button", { name: t("加回来"), exact: true }).click());
  check("and that column is in the card now", !before.includes("Cost") && (await specsOf(c)).includes("Cost"), [before, await specsOf(c)]);
});

await more("a file that was cut off while it waited", 2, async (check, c) => {
  await add(c, "old.csv", "uploaded", 20, 20);
  const w = await knowledge(c.ann);
  await hold(c.id);
  await w.upload.send(csv("new.csv"));
  check("stays so while a new one is read", await working(w, 1) && await w.stageIs("new.csv", SAYS.extracting) && await w.stageIs("old.csv", SAYS.stopped), await w.text());
  await release(c.id);
  check("and afterwards", await w.stageIs("new.csv", SAYS.done) && await gone(w) && await w.stageIs("old.csv", SAYS.stopped), await w.text());
});

await more("several files were cut off", 3, async (check, c) => {
  await add(c, "first.csv", "extracting", 20.2, 20);
  await add(c, "second.csv", "uploaded", 20.1, 20.1);
  await add(c, "third.csv", "uploaded", 20, 20);
  const w = await knowledge(c.ann), stages = async (...want: string[]) => (await Promise.all(["first.csv", "second.csv", "third.csv"].map((name, i) => w.stageIs(name, want[i], 10_000)))).every(Boolean);
  check("all three say that they were cut off", await stages(SAYS.stopped, SAYS.stopped, SAYS.stopped) && await w.progress.count() === 0, await w.text());
  await w.again("first.csv").click();
  check("extracting the first one again leaves the others as they are, each with its button", await stages(SAYS.done, SAYS.stopped, SAYS.stopped) && await gone(w) && await w.again("second.csv").count() === 1 && await w.again("third.csv").count() === 1, await w.text());
  await w.again("second.csv").click();
  check("and so for the next one", await stages(SAYS.done, SAYS.done, SAYS.stopped) && await gone(w), await w.text());
});

/** Keeps the browser's nth file from being handed over until it is let go; `lose` breaks that off for the nth one. */
async function handingOver(w: Window, o: { hold?: number; lose?: number }) {
  let n = 0, go = () => {};
  const held = new Promise<void>((r) => { go = r; });
  await w.page.route((u: URL) => u.pathname === ASKS, async (route: any) => {
    if (route.request().method() !== "POST") return route.fallback();
    n++;
    if (n === o.hold) await held;
    return n === o.lose ? route.abort() : route.fallback();
  });
  return () => go();
}

await step("three files, and the answer for the second is lost", 6, async (check, c) => {
  const w = await knowledge(c.ann), go = await handingOver(w, { hold: 2, lose: 2 });
  await w.upload.send(csv("a.csv"), csv("b.csv"), csv("c.csv"));
  check("the page says that the second of three is on its way", await isSending(w, SAYS.of(2, 3)), await w.upload.form.innerText());
  await seen(check, "which file is on its way", w.upload.sending);
  await shot("second-of-three", w);
  check("by then the page shows the first one read to the end, and the third is not there yet", await w.stageIs("a.csv", SAYS.done) && await gone(w) && await until(async () => same((await filesOf(c)).map((f) => [f.name, f.status]), [["a.csv", "ready"]])), [await filesOf(c), await w.text()]);
  go();
  check("the first and the third are read to the end", await w.stageIs("c.csv", SAYS.done) && await w.stageIs("a.csv", SAYS.done) && same(await names(c), ["a.csv", "c.csv"]), [await w.text(), await names(c)]);
  check("the second is named with what to do, and the button works again", await formSays(w, `b.csv · ${SAYS.unanswered}`) && await w.upload.ready() && await w.upload.sending.count() === 0, await w.upload.form.innerText());
  await seen(check, "what happened to the second", w.upload.says);
  await shot("second-lost", w);
});

await step("closing the page while files are on their way", 2, async (check, c) => {
  const w = await knowledge(c.ann), go = await handingOver(w, { hold: 1 });
  w.leaving.stay = true;
  await w.upload.send(csv("a.csv"), csv("b.csv"));
  await isSending(w, SAYS.of(1, 2));
  await w.page.close({ runBeforeUnload: true });
  check("the browser asks first, and who stays loses nothing", await until(() => w.leaving.asked === 1) && !w.page.isClosed() && (go(), await w.stageIs("b.csv", SAYS.done)) && same(await names(c), ["a.csv", "b.csv"]), [w.leaving, await names(c)]);
  await w.upload.ready();
  // someone who still answers that they stay: had the browser asked, the page would not load again
  await w.page.reload({ waitUntil: "load" });
  check("once all are sent it does not ask", !await w.here() && w.leaving.asked === 1, w.leaving);
});

await more("following a link inside the site while files are on their way", 2, async (check, c) => {
  const w = await knowledge(c.ann), go = await handingOver(w, { hold: 1 });
  await w.upload.send(csv("a.csv"), csv("b.csv"), csv("c.csv"));
  await isSending(w, SAYS.of(1, 3));
  await w.page.locator('a[href="/knowledge?tab=cards"]').click();
  await until(async () => await w.upload.form.count() === 0);
  go();
  check("the files not sent yet still arrive and are read", await until(async () => same((await filesOf(c)).map((f) => [f.name, f.status]), [["a.csv", "ready"], ["b.csv", "ready"], ["c.csv", "ready"]])), await filesOf(c));
  check("and the person stays where the link led", w.at() === `${KNOWLEDGE}?tab=cards` && await w.here(), w.at());
});

await more("a window that still shows the button while the file is being read", 2, async (check, c) => {
  const id = await add(c, "prices.csv", "uploaded", 10, 10), w = await knowledge(c.ann);
  await w.again("prices.csv").waitFor();
  await take(id);
  const before = await takenAt(id);
  await w.again("prices.csv").click();
  check("a click shows it as being read", await w.stageIs("prices.csv", SAYS.extracting) && await working(w, 1), await w.text());
  check("and does not start it again", await takenAt(id) === before && (await filesOf(c))[0].status === "extracting", [before, await takenAt(id)]);
});

await more("who may ask how the files are doing", 4, async (check, c) => {
  const theirs = await company(`${part}-theirs`, lang), mine = await add(c, "mine.csv", "extracting", 0, 0);
  await add(theirs, "theirs.csv", "extracting", 0, 0);
  const ask = (w: Window, query: string) => w.page.evaluate((path: string) => fetch(path, { cache: "no-store" }).then(async (r) => ({ status: r.status, body: await r.text() })), ASKS + query) as Promise<{ status: number; body: string }>;
  const w = await knowledge(c.ann), own = await ask(w, `?space=${c.id}`), other = await ask(w, `?space=${theirs.id}`), none = await ask(w, "");
  check("someone of the company gets the state of its files and of no others", own.status === 200 && same(JSON.parse(own.body), { mark: `${mine} extracting` }), own);
  check("asked for another company, the answer is 403 and says nothing of it", other.status === 403 && same(JSON.parse(other.body), { error: "forbidden" }), other);
  check("without a company named, 403 as well", none.status === 403, none);
  const nobody = await device(null);
  await nobody.go("/login");
  const out = await ask(nobody, `?space=${c.id}`);
  check("signed out, 401", out.status === 401 && same(JSON.parse(out.body), { error: "unauthorized" }), out);
});

await more("signed out in another tab while a file is read", 3, async (check, c) => {
  await add(c, "prices.csv", "extracting", 0, 0);
  const w = await knowledge(c.ann);
  await w.context.clearCookies({ name: COOKIE });
  check("the page says that it no longer updates", await until(async () => flat(await w.progress.innerText()) === SAYS.refused(1)), await w.text());
  await seen(check, "that it no longer updates", w.progress);
  await shot("signed-out", w);
  const after = w.asked(ASKS);
  await whileAnotherAsks(3);
  check("and asks nothing more", w.asked(ASKS) === after, [after, w.asked(ASKS)]);
});

type Studio = "slides" | "page";
const changed = async (w: Window, kind: Studio, id: string, before: string | null) => {
  const now = await project(id);
  if (kind === "slides") return (await w.titles()).includes("需要的支持");
  return !!now.currentVersionId && now.currentVersionId !== before && (await w.page.locator("main iframe").getAttribute("src"))?.includes(now.currentVersionId) === true;
};
/** Ann asks the AI for a change of this project, and it is kept from being saved. */
async function annAsks(c: Company, kind: Studio) {
  const { id, path } = c[kind], a = await device(c.ann);
  await a.go(path);
  await a.showTools();
  await hold(id);
  await a.composer.fill("Make it blue");
  await a.send.click();
  if (!await until(async () => { const p = await project(id); return p.lockedBy === c.ann && !!p.lockedUntil && p.lockedUntil > ago(0); })) throw new Error("the AI did not start");
  return a;
}
const free = (id: string) => until(async () => (await project(id)).lockedBy === null);
const isHeld = (w: Window) => until(() => w.shown(SAYS.held).count().then((n: number) => n === 1));
const isFree = async (w: Window) => await w.shown(SAYS.held).count() === 0;

for (const kind of ["slides", "page"] as const) await step(`two people in one project while the AI writes, ${kind}`, 3, async (check, c) => {
  const { id, path } = c[kind], lock = `/api/pages/${id}/lock`, before = (await project(id)).currentVersionId, b = await device(c.bob);
  await b.go(path);
  await annAsks(c, kind);
  await b.away(true, lock);
  await b.away(false, lock);
  check("the other one sees who has the AI write on coming back to the tab", await isHeld(b), await b.text());
  const late = await tab(b.context);
  await late.go(path);
  check("so does a window opened meanwhile", await isHeld(late), await late.text());
  await shot(`held-${kind}`, b);
  await release(id);
  check("both show the new content by themselves, and nobody is writing any more", await until(async () => await changed(b, kind, id, before) && await isFree(b) && await changed(late, kind, id, before) && await isFree(late)) && await b.here() && await late.here(), [await b.text(), await late.text()]);
  await shot(`written-${kind}`, b);
});

await more("away from the tab while the AI writes for someone else", 4, async (check, c) => {
  const { id, path } = c.slides, lock = `/api/pages/${id}/lock`;
  await annAsks(c, "slides");
  const b = await device(c.bob), beside = await tab(b.context);
  await b.go(path);
  await beside.go(path);
  await isHeld(b);
  await b.away(true, lock);
  const left = b.asked(lock), from = beside.asked(lock);
  const asked = await until(() => beside.asked(lock) >= from + 2, 30_000);
  check("the tab asks nothing while the one beside it asks twice", asked && b.asked(lock) === left, [left, b.asked(lock), beside.asked(lock) - from]);
  check("back while the AI writes: it asks once, at once, and still says who has it write", await b.away(false, lock) === 1 && await isHeld(b), await b.text());
  await b.away(true, lock);
  await release(id);
  await free(id);
  const updated = await until(async () => await changed(beside, "slides", id, null) && await isFree(beside)), old = !await changed(b, "slides", id, null);
  check("back after it has ended: it asks once, at once", updated && old && await b.away(false, lock) === 1, [updated, old]);
  check("and shows the new content", await until(async () => await changed(b, "slides", id, null) && await isFree(b)) && await b.here(), await b.text());
});

await more("going on after the AI has written for someone else", 3, async (check, c) => {
  const typed = `# Typed after the AI ${part}`, b = await device(c.bob);
  await annAsks(c, "slides");
  await b.go(c.slides.path);
  await isHeld(b);
  await b.showTools();
  await release(c.slides.id);
  await until(() => changed(b, "slides", c.slides.id, null));
  await b.panel("高级@panel").click();
  const box = b.tools.locator(`textarea[aria-label="${t("第 {n} 页", { n: 1 })}"]`);
  await box.fill(typed);
  check("the other one can edit the slides, and it is saved", await until(async () => (await project(c.slides.id)).markdown.startsWith(typed)) && (await project(c.slides.id)).markdown.includes("需要的支持"), (await project(c.slides.id)).markdown.slice(0, 200));
  await b.go(`${c.slides.path}?tab=text`);
  await b.showTools();
  check("also after a reload", await until(async () => await box.inputValue() === typed), await box.inputValue());

  const p = await device(c.bob);
  await annAsks(c, "page");
  await p.go(c.page.path);
  await isHeld(p);
  await p.showTools();
  await release(c.page.id);
  await until(() => p.composer.isEnabled());
  const before = (await project(c.page.id)).currentVersionId;
  await p.composer.fill("Now make it green");
  await p.send.click();
  check("and can have the AI change the page, which is saved as a new version", await until(async () => (await project(c.page.id)).currentVersionId !== before) && await free(c.page.id) && await until(() => changed(p, "page", c.page.id, before)), await p.text());
});

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
