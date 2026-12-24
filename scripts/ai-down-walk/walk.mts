// Temporary: fix/ai-down-notice in real browsers, against a production build, a real PostgreSQL and a stand-in for the provider
// (provider.mts). Chromium takes every step, Firefox and WebKit those that are not `more`.
//   walk.mts chromium | firefox | webkit zh | en
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, deckMessages, deckTranslations, generations, knowledgeFiles, members, orgs, users } from "../../apps/web/lib/db/schema";
import { translate, type Lang } from "../../apps/web/lib/i18n/core";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", WITHOUT_KEY = "http://localhost:3001", COOKIE = "authjs.session-token";
const [engine, lang] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", Lang];
const part = `${engine}-${lang}`;
const t = (zh: string, more?: Record<string, string | number>) => translate(lang, zh, more);

// The words as they were settled, not taken from the site's own list.
const SAYS = {
  zh: { title: "提示", ok: "知道了", down: "目前官网有问题，请联系技术支持", again: "上次没有完成，请再试一次", home: "目前官网有问题，AI 可能写不了。", ask: "给德国客户介绍我们的橱柜", change: "改短一点", failed: "翻译失败：", unclear: "这次没有完成，可以改改内容再试；如果仍然不行，请联系技术支持" },
  en: { title: "Notice", ok: "OK", down: "There's a problem with our website right now. Please contact technical support.", again: "This didn't finish last time. Please try again.", home: "There's a problem with our website right now, so the AI may not be able to write.", ask: "Introduce our cabinets to a buyer", change: "Make it shorter", failed: "Translation failed: ", unclear: "This was not finished. Please change the content and try again. If it still doesn't work, please contact technical support." },
}[lang];
const FORBIDDEN = /续费|充值|余额|密钥|OpenRouter|PROVIDER-WORDS|sk-or|insufficient|\bcredits?\b|\bAPI key\b/i;
const FILE = "price-list.csv";
const KINDS = ["slides", "page"] as const;
type Kind = (typeof KINDS)[number];

let steps = 0, expected = 0, ran = 0, passed = 0;
type Check = (what: string, ok: boolean, more?: unknown) => void;
const open: { context: any; page: any }[] = [];
const flat = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
const until = async (ok: () => Promise<boolean> | boolean, ms = 20_000) => { for (const end = Date.now() + ms; ;) { if (await ok()) return true; if (Date.now() >= end) return false; await new Promise((r) => setTimeout(r, 100)); } };
const shot = async (name: string, of: any) => {
  const data: Buffer = await of.screenshot({ type: "jpeg", quality: 45 });
  appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
};
const provider = async (mode: string) => { const r = await fetch("http://127.0.0.1:4010/mode", { method: "POST", body: mode }); if (!r.ok) throw new Error(`no mode ${mode}`); };

async function company(id: string) {
  const ann = `${id}-ann`;
  await db.insert(users).values({ id: ann, email: `${ann}@example.com`, name: "Ann Lin", lang });
  await db.insert(orgs).values({ id, slug: id, name: `Kaiyue ${id}` });
  await db.insert(members).values({ orgId: id, userId: ann, role: "admin" });
  return { id, ann };
}
type Company = Awaited<ReturnType<typeof company>>;

/** `checks` parts of the walk, in a company of their own and with nothing known about the AI; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = async (name: string, checks: number, run: (check: Check, c: Company) => Promise<void>) => {
  const n = ++steps;
  expected += checks;
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 1200)); };
  try {
    await db.delete(generations);
    await provider("works");
    await run(check, await company(`${part}-${n}`));
  } catch (e) {
    console.log(`FAIL ${part}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 900));
    for (const [i, w] of open.entries()) await shot(`broke-${n}-${i}`, w.page).catch(() => {});
  }
  for (const w of open.splice(0)) await w.context.close().catch(() => {});
  if (mine !== checks) console.log(`FAIL ${part}: ${name}: ${checks} checks expected, ${mine} ran`);
};
const more = async (...args: Parameters<typeof step>) => { if (engine === "chromium") await step(...args); };

const browser = await web("playwright-core")[engine].launch();
async function device(who: string, phone: boolean, site = SITE) {
  const viewport = phone ? { width: 390, height: 844 } : { width: 1366, height: 900 };
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, timezoneId: "Asia/Shanghai", locale: lang === "en" ? "en-GB" : "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.route((u: URL) => u.origin !== site, (route: any) => route.abort());
  const session = await encode({ token: { sub: who }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  await context.addCookies([["lang", lang], ["tz", "Asia/Shanghai"], [COOKIE, session]].map(([name, value]) => ({ name, value, url: site })));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (e: any) => console.log(`note ${part}: page error: ${String(e).slice(0, 300)}`));
  open.push({ context, page });
  const dialog = page.locator("dialog[open]"), tools = page.locator(`aside[aria-label="${t("工具")}"]`), box = tools.locator("textarea"), send = page.getByRole("button", { name: t("发送"), exact: true });
  const chat = tools.locator(`section[aria-label="${t("对话")}"]`);
  return {
    page, dialog, tools, box, send, chat,
    go: async (path: string) => { await page.goto(site + path, { waitUntil: "load", timeout: 60_000 }); await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {}); },
    /** The chat is beside the page on a desktop, and in a drawer on a phone. */
    openChat: async () => { if (phone && !(await tools.isVisible())) await page.locator("header").getByRole("button", { name: t("工具"), exact: true }).click(); await tools.waitFor(); },
    retry: () => chat.getByRole("button", { name: t("重试"), exact: true }).click(),
    words: async () => flat(await page.locator("body").innerText()),
    opened: () => until(() => dialog.isVisible()),
  };
}
type Device = Awaited<ReturnType<typeof device>>;

async function askAtHome(d: Device, kind: Kind) {
  await d.go("/home");
  if (kind === "page") await d.page.getByRole("button", { name: t("自由页面"), exact: true }).click();
  await d.page.getByRole("textbox", { name: t("要做什么"), exact: true }).fill(SAYS.ask);
  await d.page.locator("input[type=file]").first().setInputFiles({ name: FILE, mimeType: "text/csv", buffer: Buffer.from("model,moq\nK-200,30\n") });
  await d.send.click();
  await d.page.waitForURL(kind === "slides" ? /\/slides\/[^/?]+/ : /\/pages\/[^/?]+/);
  return new URL(d.page.url()).pathname.split("/")[2];
}
const kept = async (d: Device) => { const chat = flat(await d.chat.textContent()); return chat.includes(SAYS.ask) && chat.includes(FILE); };
const isWritten = (id: string) => until(async () => { const [p] = await db.select().from(decks).where(eq(decks.id, id)); return !!p.currentVersionId && p.lockedBy === null; }, 60_000);

for (const kind of KINDS) for (const phone of [false, true]) await step(`${kind} on a ${phone ? "phone" : "desktop"}`, 12, async (check, c) => {
  const d = await device(c.ann, phone), name = `${kind}-${phone ? "phone" : "desktop"}`;
  await provider("402");
  const id = await askAtHome(d, kind);
  const shown = await d.opened(), said = shown ? flat(await d.dialog.innerText()) : "";
  await shot(`window-${name}`, d.page);
  check("sent from the home page: the window says the owner's sentence, a title and a button, and no more", said === `${SAYS.title} ${SAYS.down} ${SAYS.ok}`, said);
  const fits = await d.dialog.evaluate((e: HTMLElement) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && [...e.querySelectorAll<HTMLElement>("*")].every((x) => x.scrollWidth <= x.clientWidth + 1 || getComputedStyle(x).display === "inline"); });
  check("it is on the screen as a whole", fits);
  check("nothing on the page is for the operator", !FORBIDDEN.test(await d.words()), await d.words());
  if (phone) await d.dialog.getByRole("button", { name: SAYS.ok, exact: true }).click(); else await d.page.keyboard.press("Escape");
  await d.dialog.waitFor({ state: "detached" });
  check("closed, the request and its file are still in the conversation", await kept(d), await d.chat.textContent());
  await d.openChat();
  await shot(`closed-${name}`, d.page);
  if (phone) await d.box.focus();
  check("and what is typed next goes into the box", await until(() => d.box.evaluate((e: HTMLElement) => document.activeElement === e)));
  await d.page.reload({ waitUntil: "load" });
  await d.page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  check("after a reload they are there, and no window", await kept(d) && !(await d.dialog.isVisible()), await d.chat.textContent());
  await d.openChat();
  await shot(`reloaded-${name}`, d.page);
  await d.retry();
  const again = await d.opened();
  await d.dialog.getByRole("button", { name: SAYS.ok, exact: true }).click();
  await d.dialog.waitFor({ state: "detached" });
  check("a retry that fails opens it again, and closing leads to the box", again && await kept(d) && await until(() => d.box.evaluate((e: HTMLElement) => document.activeElement === e), 5_000), { again, focus: await d.page.evaluate(() => document.activeElement?.outerHTML.slice(0, 300)) });
  await d.go("/home");
  await d.page.getByRole("textbox", { name: t("要做什么"), exact: true }).fill(SAYS.ask);
  const home = await d.words(), can = await d.send.isEnabled();
  await shot(`home-${name}`, d.page);
  check("the home page says so and lets one try", home.includes(SAYS.home) && can && !FORBIDDEN.test(home), home);
  await provider("works");
  await d.go(`/${kind === "slides" ? "slides" : "pages"}/${id}`);
  await d.openChat();
  await d.retry();
  check("once the AI works the retry writes it, without a window", await isWritten(id) && await until(async () => flat(await d.chat.textContent()).includes("WRITTEN")) && !(await d.dialog.isVisible()));
  await shot(`written-${name}`, d.page);
  const messages = await db.select().from(deckMessages).where(eq(deckMessages.deckId, id));
  check("the request is in the conversation once, with its file", messages.filter((m) => m.role === "user").length === 1 && messages.find((m) => m.role === "user")!.attachments.length === 1, messages);
  await d.go("/home");
  await shot(`home-after-${name}`, d.page);
  check("and the home page says nothing any more", !(await d.words()).includes(SAYS.home));
  await provider("401");
  await d.go(`/${kind === "slides" ? "slides" : "pages"}/${id}`);
  await d.openChat();
  await d.box.fill(SAYS.change);
  await d.tools.getByRole("button", { name: t("发送"), exact: true }).click();
  const changed = await d.opened();
  await d.dialog.getByRole("button", { name: SAYS.ok, exact: true }).click();
  check("asking for a change opens it too, and the request stays", changed && flat(await d.chat.textContent()).includes(SAYS.change));
});

for (const [kind, phone] of [["slides", true], ["page", false]] as const) await step(`${kind}, a refusal that does not say why`, 7, async (check, c) => {
  const d = await device(c.ann, phone), name = `unclear-${kind}`, address = (id: string) => `/${kind === "slides" ? "slides" : "pages"}/${id}`;
  await provider("403");
  const id = await askAtHome(d, kind);
  await d.openChat();
  const said = await until(async () => flat(await d.chat.textContent()).includes(SAYS.unclear)), words = await d.words();
  await shot(name, d.page);
  check("it is told beside the request, without a window or a word about the website", said && !(await d.dialog.isVisible()) && !words.includes(SAYS.down) && !FORBIDDEN.test(words), words);
  check("the request and its file are still in the conversation", await kept(d), await d.chat.textContent());
  await d.page.reload({ waitUntil: "load" });
  await d.page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  check("after a reload too, and still no window", await kept(d) && !(await d.dialog.isVisible()), await d.chat.textContent());
  await d.go("/home");
  check("the home page says nothing", !(await d.words()).includes(SAYS.home));
  const other = await device((await company(`${c.id}-other`)).ann, phone);
  await other.go("/home");
  await shot(`${name}-other-home`, other.page);
  check("nor does another company's", !(await other.words()).includes(SAYS.home) && await other.send.isVisible());
  await other.go("/knowledge");
  check("nor its knowledge base", await other.page.locator("h1").first().isVisible() && await other.page.locator(".note-warn").count() === 0, await other.words());
  await provider("works");
  await d.go(address(id));
  await d.openChat();
  await d.retry();
  check("and a retry can write it", await isWritten(id) && await until(async () => flat(await d.chat.textContent()).includes("WRITTEN")));
});

await more("each reason", 11, async (check, c) => {
  const d = await device(c.ann, false);
  await provider("402");
  await askAtHome(d, "slides");
  await d.opened();
  for (const [mode, opens] of [["401", true], ["402", true], ["budget", true], ["404", true], ["403", false], ["bare", false], ["held", false], ["flagged", false], ["busy", false], ["long", false], ["gone", false]] as const) {
    if (await d.dialog.isVisible()) { await d.page.keyboard.press("Escape"); await d.dialog.waitFor({ state: "detached" }); }
    await provider(mode);
    const before = (await db.select({ id: generations.id }).from(generations)).length;
    await d.retry();
    await until(async () => (await db.select({ id: generations.id }).from(generations)).length > before, 60_000);
    // the answer is on the screen once the request can be sent again
    await until(async () => await d.dialog.isVisible() || await d.chat.getByRole("button", { name: t("重试"), exact: true }).isEnabled().catch(() => false));
    const shown = await d.dialog.isVisible(), words = await d.words();
    check(`${mode}: ${opens ? "the window" : "no window, and a reason of its own"}`, shown === opens && words.includes(SAYS.down) === opens && !FORBIDDEN.test(words), words);
  }
});

await more("failures from before", 7, async (check, c) => {
  const d = await device(c.ann, false), id = `${c.id}-slides`;
  await db.insert(decks).values({ id, orgId: c.id, ownerId: c.ann, kind: "slides", title: "Cabinets", lang: "zh-CN", markdown: "# 橱柜报价\n" });
  await db.insert(knowledgeFiles).values({ orgId: c.id, name: "catalogue.pdf", kind: "pdf", purpose: "knowledge", status: "failed", error: { code: "ai.unavailable" }, uploadedBy: c.ann });
  await provider("402");
  await d.go(`/slides/${id}?tab=languages`);
  // the studio takes the reason out of the address as soon as it is shown, so the one the server led to is noted on the way
  const been: string[] = [];
  d.page.on("framenavigated", (f: any) => { if (f === d.page.mainFrame()) been.push(f.url()); });
  d.page.on("response", (r: any) => { const to = r.headers()["x-action-redirect"]; if (to) been.push(new URL(to.replace(/;(push|replace)$/, ""), SITE).href); });
  await d.dialog.locator("select[name=lang]").selectOption("en");
  await d.dialog.getByRole("button", { name: t("翻译"), exact: true }).click();
  await until(async () => (await d.words()).includes(SAYS.failed));
  const address = been.find((u) => new URL(u).searchParams.has("error")) ?? "none carried the reason";
  await shot("translation", d.page);
  check("a translation says why it failed", (await d.words()).includes(SAYS.failed + SAYS.down), await d.words());
  check("and can be tried again", await d.dialog.getByRole("button", { name: t("翻译"), exact: true }).isEnabled());
  await d.go("/knowledge");
  await shot("knowledge-down", d.page);
  check("so does a file in the knowledge base", (await d.words()).includes(SAYS.down), await d.words());
  await provider("works");
  await askAtHome(d, "slides");
  await until(async () => (await db.select().from(generations)).some((g) => g.status === "ok"), 60_000);
  await d.go("/knowledge");
  await shot("knowledge-again", d.page);
  const words = await d.words();
  check("once the AI works the file says to try again, beside the button that does", words.includes(SAYS.again) && !words.includes(SAYS.down) && await d.page.getByRole("button", { name: t("重新抽取"), exact: true }).isVisible(), words);
  await d.go(address.replace(SITE, ""));
  check("and the translation too, when its address is opened again", (await d.words()).includes(SAYS.failed + SAYS.again), { address, words: await d.words() });
  await shot("translation-again", d.page);
  await until(() => !new URL(d.page.url()).searchParams.has("error"));
  await d.page.reload({ waitUntil: "load" });
  await d.dialog.waitFor();
  check("once shown it has left the address: loading the page again says nothing of it", !new URL(d.page.url()).searchParams.has("error") && !(await d.words()).includes(SAYS.failed), { url: d.page.url(), words: await d.words() });
  await d.dialog.locator("select[name=lang]").selectOption("en");
  await d.dialog.getByRole("button", { name: t("翻译"), exact: true }).click();
  const saved = () => db.select().from(deckTranslations).where(eq(deckTranslations.deckId, id));
  check("which then works", await until(async () => (await saved()).length === 1) && !(await d.words()).includes(SAYS.failed), await d.words());
});

await more("without a key", 2, async (check, c) => {
  const d = await device(c.ann, false, WITHOUT_KEY), id = `${c.id}-slides`;
  await db.insert(decks).values({ id, orgId: c.id, ownerId: c.ann, kind: "slides", title: "Cabinets", lang: "en", markdown: "# Cabinets\n" });
  await d.go("/home");
  await d.page.getByRole("textbox", { name: t("要做什么"), exact: true }).fill(SAYS.ask);
  check("the home page keeps the text and does not send it", await d.send.isDisabled() && await d.page.locator("#ai-unavailable").isVisible());
  await d.go(`/slides/${id}`);
  await d.box.fill(SAYS.change);
  await d.tools.getByRole("button", { name: t("发送"), exact: true }).click();
  check("the studio opens the window", await d.opened() && flat(await d.dialog.innerText()).includes(SAYS.down));
});

await browser.close();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
