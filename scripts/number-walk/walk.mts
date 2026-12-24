// Temporary: fix/number-text in real browsers, against a production build and a real PostgreSQL.
//   walk.mts chromium | firefox | webkit desktop | phone
// The same words are read letter for letter in the studio, on the link and in the slide show, before and after a word next to them is changed.
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, members, orgs, users } from "../../apps/web/lib/db/schema";
import { publishDeck } from "../../apps/web/lib/publish";
import { replaceDeckData } from "../../apps/web/lib/slides/store";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000";
const [engine, view] = process.argv.slice(2) as ["chromium" | "firefox" | "webkit", "desktop" | "phone"];
const part = `${engine}-${view}`, phone = view === "phone";
const CHECKS = 23;

/** Each block as it is written and as it has to be read; `typed` is what is added to it in the studio. */
type Block = { md: string; reads: string; typed?: string };
const same = (text: string, typed?: string): Block => ({ md: text, reads: text, typed });
const TITLE = same("尺寸 10*20*30 mm", "改");
const HEADING = same("报价 US$3~5，US$8~10", "改");
const LIST = [same("交期 3~5 天，8~10 人", "改"), same("<M8> 螺丝和 <A1>型", "改"), { md: "~~3~5 元~~ 和 **10*20 mm** 起", reads: "3~5 元 和 10*20 mm 起", typed: "改" },
  same("箱 10mm*20mm*30mm", "改"), same('屏 10"*20"*30"', "改"), { md: "板 {{v:a}}*{{v:b}}*{{v:c}}", reads: "板 10*20*30", typed: "改" }];
/** The last three of the list. */
const SIZES = LIST.slice(-3);
const CELLS = [same("型号"), same("数值"), same("SUS<b10>"), same("约 ~5 kg，~8 kg", "改")];
const TEXT = same("详见 https://a.example.com/~me/~you?a=1*2*3 这一页", "改");
const TAG = same('<A1 title="<img src=x onerror=window.broken=1>"> 一件');
const NOTE = same("备注 3~5 天，8~10 人，10*20*30 mm");
/** Typed as a new list item, in one go. */
const NEW = ">10 件 3~5 天，8~10 人，5*6*7 <C3>";
const MARKDOWN = [
  `# ${TITLE.md}`,
  `## ${HEADING.md}\n\n${LIST.map((b) => `- ${b.md}`).join("\n")}`,
  `## 表\n\n| ${CELLS[0].md} | ${CELLS[1].md} |\n| --- | --- |\n| ${CELLS[2].md} | ${CELLS[3].md} |\n\n${TEXT.md}\n\n${TAG.md}\n\n???\n${NOTE.md}`,
].join("\n\n---\n\n");
const words = (edited: boolean) => {
  const of = (b: Block) => b.reads + (edited && b.typed ? b.typed : "");
  return [TITLE, HEADING, ...LIST].map(of).concat(edited ? [NEW] : [], ["表"], [...CELLS, TEXT, TAG, NOTE].map(of));
};

let ran = 0, passed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${part}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 1500)); };
const until = async (ok: () => Promise<boolean>, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok().catch(() => false)) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };
const shot = async (name: string, page: any) => {
  const data: Buffer = await page.screenshot({ type: "jpeg", quality: 40 });
  appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join(""));
};

/** What stands in the page's blocks, letter for letter, and what is struck, slanted or not text at all. */
const read = (frame: any): Promise<{ words: string[]; struck: string[]; slanted: number; broken: boolean }> => frame.evaluate(() => {
  const said = (e: Element) => (e.textContent ?? "").replace(/\u200b/g, "").trim();
  const inside = (selector: string) => [...document.querySelectorAll(`main.wd-deck ${selector}`)];
  const blocks = "h1,h2,p,li,th,td".split(",").map((t) => `main.wd-deck ${t}`).join(",");
  return {
    words: [...document.querySelectorAll(blocks)].map(said), struck: inside("del").map(said), slanted: inside("em").length,
    broken: "broken" in window || inside("img").length > 0,
  };
});
function shows(where: string, got: Awaited<ReturnType<typeof read>>, edited: boolean) {
  const want = words(edited);
  check(`${where}: every word is there, letter for letter`, JSON.stringify(got.words) === JSON.stringify(want), { got: got.words, want });
  check(`${where}: sizes with units, in inches and from the data keep their signs`, SIZES.every((b) => got.words.includes(b.reads + (edited ? b.typed : ""))), got.words);
  check(`${where}: only what was struck out is, and no tag became HTML`, JSON.stringify(got.struck) === '["3~5 元"]' && got.slanted === 0 && !got.broken, got);
}

const browser = await web("playwright-core")[engine].launch();
const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: part }).returning();
const [owner] = await db.insert(users).values({ email: `${part}@example.com`, name: "Lin", lang: "zh" }).returning();
await db.insert(members).values({ orgId: org.id, userId: owner.id, role: "admin" });
const [made] = await db.insert(decks).values({ orgId: org.id, ownerId: owner.id, kind: "slides", title: "报价", lang: "zh-CN", markdown: MARKDOWN }).returning();
const value = (key: string, n: number) => ({ key, label: key, value: n, source: null, edited: null });
await replaceDeckData(made.id, { values: { a: value("a", 10), b: value("b", 20), c: value("c", 30) }, charts: {} }, db);
const deck = async () => (await db.select().from(decks).where(eq(decks.id, made.id)))[0];
const publish = async () => publishDeck(await deck(), org, owner.id);

async function device(signedIn: boolean) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, locale: "zh-CN", ...(phone ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  // tsx names the functions below with a helper the browser does not have
  await context.addInitScript("globalThis.__name = (f) => f");
  await context.route((u: URL) => u.hostname !== "localhost", (route: any) => route.abort());
  const session = signedIn ? [["authjs.session-token", await encode({ token: { sub: owner.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" })]] : [];
  await context.addCookies([["lang", "zh"], ...session].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const frame = async (selector: string) => {
    const inner = (await (await page.waitForSelector(selector, { state: "attached" })).contentFrame())!;
    await inner.waitForSelector("main.wd-deck h1", { state: "attached" });
    return inner;
  };
  return { page, frame };
}

const reader = await device(false), member = await device(true);
const link = async (edited: boolean, name: string) => {
  const { slug } = await publish();
  await reader.page.goto(`${SITE}/p/${slug}`, { waitUntil: "load", timeout: 60_000 });
  const frame = await reader.frame("#wd-frame");
  shows(name, await read(frame), edited);
  await frame.evaluate(() => document.querySelectorAll("section.slide")[1].scrollIntoView({ behavior: "instant" }));
  await reader.page.waitForTimeout(800);
  await shot(edited ? "link-after" : "link-before", reader.page);
};
const show = async (edited: boolean, name: string) => {
  await member.page.goto(`${SITE}/api/decks/${made.id}/preview?mode=present`, { waitUntil: "load", timeout: 60_000 });
  await until(async () => (await member.page.locator("main.wd-deck, #wd-frame").count()) > 0);
  const frame = await member.page.locator("#wd-frame").count() ? await member.frame("#wd-frame") : member.page.mainFrame();
  shows(name, await read(frame), edited);
  await member.page.keyboard.press("ArrowRight");
  await member.page.waitForTimeout(800);
  await shot(edited ? "show-after" : "show-before", member.page);
};
const studio = async () => {
  await member.page.goto(`${SITE}/slides/${made.id}`, { waitUntil: "load", timeout: 60_000 });
  const frame = await member.frame('iframe[title="preview"]');
  await frame.waitForSelector("[data-wd-at]");
  return frame;
};

/** Clicks the block and puts the caret at its end: on a phone the End key only goes to the end of the line. */
async function clickEnd(frame: any, reads: string) {
  const n = await frame.evaluate((want: string) => [...document.querySelectorAll("[data-wd-at]")].findIndex((e) => e.textContent!.replace(/\u200b/g, "").trim() === want), reads);
  const block = frame.locator("[data-wd-at]").nth(n);
  if (n < 0) throw new Error(`no block reads ${reads}: ${JSON.stringify((await read(frame)).words)}`);
  await block.scrollIntoViewIfNeeded();
  // near the start: an address in the middle is a link, a number from the data opens the data. On a phone a line is a few pixels high.
  await block.click({ position: { x: 2, y: (await block.boundingBox())!.height / 2 } });
  await block.evaluate((e: Element) => { const s = getSelection()!; s.selectAllChildren(e); s.collapseToEnd(); });
}

try {
  await link(false, "the link");
  await show(false, "the slide show");
  let frame = await studio();
  shows("the studio", await read(frame), false);
  await shot("studio-before", member.page);

  const blocks = [TITLE, HEADING, ...LIST, ...CELLS, TEXT].filter((b) => b.typed);
  for (const b of blocks) { await clickEnd(frame, b.reads); await member.page.keyboard.type(b.typed!); }
  await clickEnd(frame, LIST.at(-1)!.reads + LIST.at(-1)!.typed);
  await member.page.keyboard.press("Enter");
  await member.page.keyboard.type(NEW);
  shows("the studio while typing", await read(frame), true);
  await shot("studio-typed", member.page);
  const saved = await until(async () => { const { markdown } = await deck(); return (markdown.match(/改/g) ?? []).length === blocks.length && /5\\?\*6\\?\*7.*C3/.test(markdown); });
  const { markdown } = await deck();
  check("what was typed is saved", saved, markdown);
  check("the address is saved as it was", markdown.includes("https://a.example.com/~me/~you?a=1*2*3") && !markdown.includes("~you?a=1\\*"), markdown);

  frame = await studio();
  shows("the studio opened again", await read(frame), true);
  await link(true, "the link published again");
  await show(true, "the slide show after the change");
} catch (e) { console.log(`FAIL ${part} broke off`, String((e as Error).stack ?? e).slice(0, 1500)); await shot("broke-off", member.page).catch(() => {}); }
await browser.close();
console.log(`checks (${part}): expected ${CHECKS}, ran ${ran}, passed ${passed}`);
process.exit(ran === CHECKS && passed === CHECKS ? 0 : 1);
