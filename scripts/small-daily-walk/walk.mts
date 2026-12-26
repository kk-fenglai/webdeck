// Temporary: fix/small-daily in real browsers, against a production build and a real PostgreSQL. Chromium takes every step, Firefox and
// WebKit those that are not `more`.
//   walk.mts chromium | firefox | webkit zh | en
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { translate, type Lang } from "../../apps/web/lib/i18n/core";
import { readBar, type Bar } from "./bar.mts";
import { BRAND, company, isPublished, project, TITLE, written, type Company } from "./seed.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", PHONES = [360, 375, 390], TALL = 844;
const [engine, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", Lang];
const part = `${engine}-${lang}`;
const t = (zh: string, more?: Record<string, string | number>) => translate(lang, zh, more);

// The words as they were settled, not taken from the site's own list.
type State = "new" | "live" | "outdated";
const SAYS = {
  zh: { present: "放映", publish: { new: "发布", live: "发布设置", outdated: "发布更新" }, tools: "工具", more: "更多", style: "风格",
    named: ["给德国客户做报价，标题叫 Alpine 报价单，三款产品", "Alpine 报价单"], plain: "给德国客户介绍我们的橱柜", cards: ["起订量 30", "缺少价格 / 起订量 / 交期"], guide: "价格、起订量、交期", not: /MOQ/i },
  en: { present: "Present", publish: { new: "Publish", live: "Link settings", outdated: "Publish update" }, tools: "Tools", more: "More", style: "Style",
    named: ["A quotation for a German buyer, title: Alpine Kitchens, three products", "Alpine Kitchens"], plain: "Introduce our cabinets to a buyer", cards: ["MOQ 30", "missing price / MOQ / lead time"], guide: "price, MOQ and lead time", not: /起订量/ },
}[lang];
/** What the stand-in for the AI calls everything it writes. */
const COVER = { slides: "第三季度经营汇报", page: "示例页面" };
type Kind = keyof typeof COVER;
const KINDS = ["slides", "page"] as const;

let steps = 0, expected = 0, ran = 0, passed = 0;
type Check = (what: string, ok: boolean, more?: unknown) => void;
const open: { context: any; page: any }[] = [];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const flat = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
const until = async (ok: () => Promise<boolean> | boolean, ms = 20_000) => { for (const end = Date.now() + ms; ;) { if (await ok()) return true; if (Date.now() >= end) return false; await new Promise((r) => setTimeout(r, 100)); } };
/** Whether everything has faded in, every picture on the screen has come and the letters have their font, in the page and in what it embeds. */
const STILL = `document.fonts.status === "loaded"
  && document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().endTime === Infinity)
  && [...document.images].every((i) => { const r = i.getBoundingClientRect(); return i.complete || !i.getClientRects().length || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth; })`;
const still = (page: any) => until(async () => (await Promise.all(page.frames().map((f: any) => Promise.race([f.evaluate(STILL).catch(() => f.isDetached()), new Promise((r) => setTimeout(r, 3_000, false))])))).every(Boolean), 15_000);
const shot = async (name: string, of: any) => {
  if (!await still(of.page?.() ?? of)) throw new Error(`${name}: the page did not come to rest`);
  const data: Buffer = await of.screenshot({ type: "jpeg", quality: 45 });
  appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
};
/** `checks` parts of the walk, in a company of their own; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = async (name: string, checks: number, run: (check: Check, c: Company) => Promise<void>) => {
  if (process.env.ONLY && !name.startsWith(process.env.ONLY)) return;
  const n = ++steps;
  expected += checks;
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 1200)); };
  try { await run(check, await company(`${part}-${n}`, lang)); } catch (e) {
    console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900));
    for (const [i, w] of open.entries()) await shot(`broke-${n}-${i}`, w.page).catch(() => {});
  }
  for (const w of open.splice(0)) await w.context.close().catch(() => {});
  if (mine !== checks) console.log(`FAIL ${part}: ${name}: ${checks} checks expected, ${mine} ran`);
};
const more = async (...args: Parameters<typeof step>) => { if (engine === "chromium") await step(...args); };

const browser = await web("playwright-core")[engine].launch();
/** A browser session of this person's, on a phone or a desktop; closed at the end of the step. */
async function device(who: string, phone: boolean) {
  const viewport = phone ? { width: 390, height: TALL } : { width: 1366, height: 900 };
  const context = await browser.newContext({ viewport, deviceScaleFactor: phone ? 2 : 1, timezoneId: "Asia/Shanghai", locale: lang === "en" ? "en-GB" : "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.route((u: URL) => u.origin !== SITE, (route: any) => route.abort());
  const session = await encode({ token: { sub: who }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], [COOKIE, session]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (e: any) => console.log(`note ${part}: page error: ${String(e).slice(0, 300)}`));
  open.push({ context, page });
  const header = page.locator("header"), dialog = page.locator("dialog[open]"), tools = page.locator(`aside[aria-label="${t("工具")}"]`);
  return {
    context, page, header, dialog, tools,
    go: async (path: string) => { await page.goto(SITE + path, { waitUntil: "load", timeout: 60_000 }); await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {}); await page.evaluate(() => document.fonts.ready.then(() => true)); },
    wide: async (width: number) => { await page.setViewportSize({ width, height: TALL }); await until(() => page.evaluate((w: number) => innerWidth === w, width)); },
    press: (name: string) => header.getByRole("button", { name, exact: true }).click(),
    close: async () => { await dialog.getByRole("button", { name: t("关闭"), exact: true }).first().click(); await dialog.waitFor({ state: "detached" }); },
    title: async () => flat(await header.locator("h1").innerText()),
  };
}
type Device = Awaited<ReturnType<typeof device>>;

const publishWords = (kind: Kind, state: State) => (kind === "slides" ? SAYS.publish[state] : SAYS.publish.new);
const barWords = (kind: Kind, state: State) => [...(kind === "slides" ? [SAYS.present] : []), publishWords(kind, state), SAYS.tools];
const ofBar = (bar: Bar) => ({ title: bar.title, within: bar.within, apart: bar.apart, sideways: bar.sideways, buttons: bar.buttons.map((b) => ({ ...b, left: Math.round(b.left), right: Math.round(b.right) })) });

/** Publishes with the window behind the button, as a person does. */
async function publish(d: Device, kind: Kind, id: string) {
  await d.press(SAYS.publish.new);
  await d.dialog.getByRole("button", { name: SAYS.publish.new, exact: true }).click();
  if (!await until(() => isPublished(id))) throw new Error("it was not published");
  await d.dialog.locator("p.note").first().waitFor();
  await d.close();
  await d.header.getByRole("button", { name: publishWords(kind, "live"), exact: true }).waitFor();
}
/** Changes the first slide by hand, so that the link is behind. */
async function change(d: Device, id: string) {
  await d.press(SAYS.tools);
  await d.tools.getByRole("button", { name: t("高级@panel"), exact: true }).click();
  await d.tools.locator(`textarea[aria-label="${t("第 {n} 页", { n: 1 })}"]`).fill(`# ${TITLE[lang]}\n\nKaiyue, spring`);
  if (!await until(async () => (await project(id)).markdown.includes("spring"))) throw new Error("the change was not saved");
  await d.page.keyboard.press("Escape");
  await d.tools.waitFor({ state: "hidden" });
  await d.header.getByRole("button", { name: SAYS.publish.outdated, exact: true }).waitFor();
}

/** How many letters of the title have to be left. The least there are is "Alp…", in English, 360 wide, once it is published. */
const MIN_TITLE = 2;

/** On a phone: every button says its word, whole and across; nothing sticks out; and the title is more than a "…". */
async function phoneBars(check: Check, d: Device, kind: Kind, state: State) {
  for (const width of PHONES) {
    await d.wide(width);
    const bar = await readBar(d.page), said = bar.buttons.filter((b) => b.words), at = `${state}, ${width} wide`;
    await shot(`bar-${kind}-${state}-${width}`, d.header);
    console.log(`note ${part}: ${kind}, ${at}: the title has ${bar.title.room}px and shows "${bar.title.shown}" of "${bar.title.text}"`);
    check(`${at}: the buttons say their words, whole, in place of an icon, over two lines at most when there are two words, and are no wider than those`, same(said.map((b) => b.words), barWords(kind, state))
      && said.every((b) => b.whole && b.icon === 0 && b.slack <= 1 && b.lines >= 1 && b.lines <= b.words.split(" ").length), ofBar(bar));
    check(`${at}: nothing sticks out or lies over another`, bar.within && bar.apart && !bar.sideways && bar.buttons.every((b) => b.hit), ofBar(bar));
    check(`${at}: the title is more than a "…"`, bar.title.text === TITLE[lang] && bar.title.shown.trim().length >= MIN_TITLE, bar.title);
  }
  await d.wide(390);
}

for (const kind of KINDS) await step(`the top bar of ${kind} on a phone`, kind === "slides" ? 27 : 18, async (check, c) => {
  const d = await device(c.ann, true), { id, path } = c[kind];
  await d.go(path);
  await phoneBars(check, d, kind, "new");
  await publish(d, kind, id);
  await phoneBars(check, d, kind, "live");
  await shot(`phone-${kind}`, d.page);
  if (kind === "page") return;
  await change(d, id);
  await phoneBars(check, d, kind, "outdated");
});

for (const kind of KINDS) await step(`the top bar of ${kind} at 320`, 3, async (check, c) => {
  const d = await device(c.ann, true);
  await d.wide(320);
  await d.go(c[kind].path);
  const bar = await readBar(d.page), names = barWords(kind, "new");
  await shot(`bar-${kind}-new-320`, d.header);
  check("the buttons are icons without words", bar.buttons.every((b) => !b.words && b.icon >= 16) && names.every((n) => bar.buttons.some((b) => b.name === n)), ofBar(bar));
  check("all of them are on the screen, with nothing on top", bar.within && bar.apart && !bar.sideways && bar.buttons.every((b) => b.hit), ofBar(bar));
  await d.press(SAYS.more);
  const menu = await until(() => d.page.locator("[role=menu]").isVisible());
  await d.page.keyboard.press("Escape");
  await d.press(SAYS.publish.new);
  const window = await until(() => d.dialog.isVisible());
  await d.close();
  await d.press(SAYS.tools);
  const drawer = await until(() => d.tools.isVisible());
  await d.page.keyboard.press("Escape");
  await d.tools.waitFor({ state: "hidden" });
  let shown = true;
  if (kind === "slides") [shown] = await Promise.all([d.context.waitForEvent("page").then(() => true), d.press(SAYS.present)]);
  check("each does what it is for", menu && window && drawer && shown, { menu, window, drawer, shown });
});

for (const kind of KINDS) await step(`the top bar of ${kind} at 1366 is as it was`, 2, async (check, c) => {
  const d = await device(c.ann, false);
  await d.go(c[kind].path);
  const bar = await readBar(d.page), said = bar.buttons.filter((b) => b.words), names = [SAYS.more, t("分享"), ...barWords(kind, "new").slice(0, -1)];
  await shot(`desktop-${kind}`, d.page);
  check("icon and word on one line in the usual size, and no button for the tools", same(said.map((b) => b.words), names) && said.every((b) => b.icon >= 16 && b.lines === 1 && b.whole && b.height === 36 && b.font === "14px" && b.padding === "12px"), ofBar(bar));
  check("the whole title is there, and nothing sticks out", bar.title.shown === TITLE[lang] && bar.within && bar.apart && !bar.sideways, ofBar(bar));
});

type Style = { name: string; picture: string | null; loaded: number[]; colours: string[] };
/** Each style in the open window once it has been scrolled to, as a person going through them sees it. */
async function styles(d: Device): Promise<Style[]> {
  const options = d.dialog.getByRole("option");
  await options.first().waitFor();
  const found: Style[] = [];
  for (let i = 0; i < await options.count(); i++) {
    const o = options.nth(i);
    await o.scrollIntoViewIfNeeded();
    await until(() => o.evaluate((e: HTMLElement) => e.querySelector("img")?.complete ?? true), 10_000);
    found.push(await o.evaluate((e: HTMLElement) => {
      const img = e.querySelector("img");
      return { name: e.lastElementChild!.textContent ?? "", picture: img?.getAttribute("src") ?? null, loaded: img ? [img.naturalWidth, img.naturalHeight] : [], colours: [...e.querySelectorAll<HTMLElement>("[style]")].map((s) => getComputedStyle(s).backgroundColor) };
    }));
  }
  return found;
}
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
function checkStyles(check: Check, where: string, found: Style[]) {
  check(`${where}: eleven styles, and no broken picture`, found.length === 11 && found.every((s) => !s.picture || same(s.loaded, [320, 180])), found);
  const drawn = found.filter((s) => !s.picture);
  check(`${where}: Vellum has its picture, and only Vault is drawn, in the company's colours`, found.find((s) => s.name === "Vellum")?.picture === "/themes/vellum.jpg"
    && same(drawn.map((s) => s.name), ["Vault"]) && drawn[0].colours.includes(rgb(BRAND.primary)) && drawn[0].colours.includes(rgb(BRAND.secondary)), found);
}
await step("the styles", 6, async (check, c) => {
  const d = await device(c.ann, true), button = d.page.getByRole("button", { name: new RegExp(`^${SAYS.style} · `) }), vellum = d.dialog.getByRole("option").filter({ hasText: "Vellum" });
  await d.go("/home");
  await button.click();
  checkStyles(check, "on the home page", await styles(d));
  await vellum.scrollIntoViewIfNeeded();
  await shot("styles-home", d.page);
  await vellum.click();
  check("on the home page: a click on Vellum chooses it", await until(async () => flat(await button.innerText()) === `${SAYS.style} · Vellum`), await button.innerText());
  await d.go(c.slides.path);
  await d.press(SAYS.more);
  await d.page.getByRole("menuitem", { name: t("换个风格"), exact: true }).click();
  checkStyles(check, "in the studio", await styles(d));
  await d.dialog.getByRole("option").filter({ hasText: "Vault" }).scrollIntoViewIfNeeded();
  await shot("styles-studio", d.page);
  await vellum.click();
  check("in the studio: a click on Vellum changes the slides to it", await until(async () => (await project(c.slides.id)).theme === "vellum"), (await project(c.slides.id)).theme);
});

/** Types a request on the home page and sends it; gives the project that opens. */
async function ask(d: Device, kind: Kind, words: string) {
  await d.go("/home");
  if (kind === "page") await d.page.getByRole("button", { name: t("自由页面"), exact: true }).click();
  await d.page.getByRole("textbox", { name: t("要做什么"), exact: true }).fill(words);
  await d.page.getByRole("button", { name: t("发送"), exact: true }).click();
  await d.page.waitForURL(kind === "slides" ? /\/slides\/[^/?]+/ : /\/pages\/[^/?]+/);
  await d.header.locator("h1").waitFor();
  return new URL(d.page.url()).pathname.split("/")[2];
}
const isWritten = (id: string) => until(async () => { const p = await project(id); return !!p.currentVersionId && p.lockedBy === null; }, 60_000);
const listed = async (d: Device, id: string) => (await d.page.locator(`main a[href$="/${id}"]`).allInnerTexts()).map(flat).join(" ");

for (const kind of KINDS) await step(`a title asked for by name, ${kind}`, 3, async (check, c) => {
  const [words, title] = SAYS.named, d = await device(c.ann, true), id = await ask(d, kind, words);
  check("the project has that name as soon as it opens", await d.title() === title, await d.title());
  const done = await isWritten(id), cover = (await written(id)).includes(COVER[kind]);
  await until(() => d.header.getByRole("button", { name: SAYS.publish.new, exact: true }).isEnabled());
  await shot(`named-${kind}`, d.page);
  check("and keeps it when the AI has written another title on it", done && cover && await d.title() === title && (await project(id)).title === title, [done, cover, await d.title(), (await project(id)).title]);
  await d.page.reload({ waitUntil: "load" });
  const again = await d.title();
  await d.go("/home");
  check("also after a reload and in the list of projects", again === title && (await listed(d, id)).includes(title), [again, await listed(d, id)]);
});

for (const kind of KINDS) await more(`a request that names no title, ${kind}`, 2, async (check, c) => {
  const d = await device(c.ann, true), id = await ask(d, kind, SAYS.plain);
  check("the project is called by the request's words at first", await d.title() === SAYS.plain, await d.title());
  check("and by its own title once it is written", await isWritten(id) && await until(async () => await d.title() === COVER[kind]) && (await project(id)).title === COVER[kind], [await d.title(), (await project(id)).title]);
});

await more("the minimum order in the knowledge base", 2, async (check, c) => {
  const d = await device(c.ann, true);
  await d.go("/knowledge?tab=cards");
  await d.page.evaluate(() => document.querySelectorAll("details").forEach((e) => { e.open = true; }));
  const cards = flat(await d.page.locator("main").innerText());
  await shot("cards", d.page);
  check("the product cards name it in the reader's language, on a card, without details and in the forms", SAYS.cards.every((w) => cards.includes(w)) && !SAYS.not.test(cards), cards);
  await d.go("/guides/knowledge-base");
  const guide = flat(await d.page.locator("body").innerText());
  check("so does the guide", guide.includes(SAYS.guide) && !SAYS.not.test(guide), guide);
});

// How long the preview stays empty after the AI has written a page; asked for with ONLY=preview.
if (process.env.ONLY) for (let turn = 1; turn <= 4; turn++) await step(`preview ${turn}`, 2, async (check, c) => {
  const d = await device(c.ann, true), id = await ask(d, "page", SAYS.named[0]);
  await isWritten(id);
  await until(() => d.header.getByRole("button", { name: SAYS.publish.new, exact: true }).isEnabled());
  const from = Date.now(), text = async () => (await Promise.all(d.page.frames().slice(1).map((f: any) => f.evaluate("document.body?.innerText ?? ''").catch(() => "")))).join("").trim();
  await shot(`preview-${turn}-0`, d.page);
  const came = await until(async () => (await text()).includes(COVER.page), 20_000), after = Date.now() - from;
  await shot(`preview-${turn}-1`, d.page);
  await d.page.waitForTimeout(3_000);
  await shot(`preview-${turn}-2`, d.page);
  console.log(`note ${part}: preview ${turn}: written text there: ${came}, after ${after} ms; frames ${d.page.frames().map((f: any) => f.url()).join(" ")}`);
  check("the page the AI wrote shows by itself", came);
  await d.page.reload({ waitUntil: "load" });
  check("and after a reload", await until(async () => (await text()).includes(COVER.page), 20_000));
  await shot(`preview-${turn}-3`, d.page);
});

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
