// The rule about wording and the notice about it: every prompt that writes a page carries the one rule, the words
// somebody asked for come through every save unchanged, and each save names them.
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { and, desc, eq } from "drizzle-orm";
import { db } from "./db";
import { deckMessages, decks, deckVersions, members, orgs, users } from "./db/schema";
import type { StreamEnd } from "./ai/client";
import { DRAFT_SYSTEM, EDIT_SYSTEM, REWRITE_SYSTEM } from "./ai/page";
import { PAGE_SYSTEM, REPORT_SYSTEM } from "./ai/slides";
import { COPY_RULES, wordingNotices } from "./ai/style-rules";
import { answer, INSTRUCTIONS, SIGNED_IN_INSTRUCTIONS } from "./connector/protocol";
import { pageText, slidesText } from "./content-lang";
import { runPageTurn, type PageTurnIo } from "./pages/run-page-turn";
import { createPageVersion, currentPageVersion } from "./publish";
import { runTurn } from "./slides/run-turn";
import { saveReply, saveTurn } from "./slides/store";
import { reportSlides } from "./slides/turn";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCES = ["lib", "app", "components"].flatMap((dir) => readdirSync(`${ROOT}${dir}`, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
  .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts")).map((file) => ({ file, code: readFileSync(ROOT + file, "utf8") }));

/** Every system prompt in the code, by its file and the name it is passed under: the prompts that write a page, or why it writes none. */
const PROMPTS: Record<string, string[] | string> = {
  "lib/ai/slides.ts reportSystem": [REPORT_SYSTEM, PAGE_SYSTEM],
  "lib/ai/page.ts DRAFT_SYSTEM": [DRAFT_SYSTEM],
  "lib/ai/page.ts REWRITE_SYSTEM": [REWRITE_SYSTEM],
  "lib/ai/page.ts EDIT_SYSTEM": [EDIT_SYSTEM],
  "lib/connector/protocol.ts instructionsFor": [INSTRUCTIONS, SIGNED_IN_INSTRUCTIONS],
  "lib/ai/translate.ts translateSystem": "says what the page already says, in another language",
  "lib/ai/extract.ts SYSTEM": "copies a file's facts into product cards",
  "lib/ai/vision.ts DESCRIBE": "describes a picture to another prompt",
  "lib/ai/vision.ts TRANSCRIBE": "copies out a scanned page",
  "lib/ai/vision.ts mode.system": "one of the two above",
};

test("every system prompt that writes a page carries the wording rule once; a new prompt is named until it does", () => {
  for (const { file, code } of SOURCES) {
    if (file === "lib/ai/client.ts") continue;
    assert.doesNotMatch(code, /role: "system"|[{,]\s*system\s*[,}]/, `${file}: pass the prompt to lib/ai/client.ts as "system: NAME", so that this test sees it`);
    for (const [, name] of code.matchAll(/\b(?:system|instructions): *([\w.]+|\S)/g)) {
      if (name === "string") continue;
      assert.ok(`${file} ${name}` in PROMPTS, `${file} sends the system prompt ${name}, which is not listed in PROMPTS. If it writes text that readers see, put COPY_RULES in it`);
    }
  }
  for (const [name, prompts] of Object.entries(PROMPTS)) {
    if (typeof prompts === "string") continue;
    for (const prompt of prompts) assert.equal(prompt.split(COPY_RULES).length - 1, 1, `${name} must carry COPY_RULES exactly once`);
  }
});

test("the list of phrases is written in one file only", () => {
  const listed = ["赋能", "一站式", "全方位", "引领", "unparalleled", "cutting-edge", "world-class", "game-changer"];
  assert.deepEqual(SOURCES.filter(({ code }) => listed.filter((p) => code.includes(p)).length > 2 || /never use these phrases/i.test(code)).map((s) => s.file), ["lib/ai/style-rules.ts"]);
});

test("the notice names each phrase and emoji, in the language of the reply", () => {
  assert.deepEqual(wordingNotices("一站式采购服务 🚀，A One Stop shop", "zh"), ["文案里有不建议的写法：一站式、one-stop、emoji"]);
  assert.deepEqual(wordingNotices("一站式采购服务 🚀", "en"), ["The text has wording we advise against: 一站式, emoji"]);
  assert.deepEqual(wordingNotices("© 2026 Kaiyue™ ✔ 304 steel", "en"), []);
});

const LISTED = [
  "赋能", "一站式", "全方位", "引领", "打造", "革命性", "颠覆", "极致", "前沿", "全链路", "深耕", "匠心", "行业领先", "国际领先", "值得信赖",
  "seamlessly", "cutting-edge", "state-of-the-art", "world-class", "best-in-class", "game-changer", "game-changing", "revolutionary",
  "unparalleled", "unlock", "elevate", "empower", "leverage", "synergy", "holistic", "robust solution", "one-stop", "in today's fast-paced",
  "look no further", "we are proud to", "your trusted partner",
];
for (const product of ["无缝钢管", "电助力自行车", "seamless steel pipe"]) test(`the product name ${product} gets no notice, and every listed phrase beside it still does`, () => {
  assert.deepEqual(wordingNotices(`我们生产${product}`, "zh"), []);
  assert.deepEqual(wordingNotices(`我们生产${product}。${LISTED.join(" ")}`, "zh"), [`文案里有不建议的写法：${LISTED.join("、")}`]);
});

test("only what a reader sees is looked at", () => {
  const unseen = `<!DOCTYPE html><html><head><title>t</title><style>.holistic{content:"赋能"}</style></head><body class="leverage"><!-- 一站式 --><script>const unlock = "🚀"</script><img alt="世界一站式" data-wd-gen="打造"><p>采购服务</p></body></html>`;
  assert.deepEqual(wordingNotices(pageText(unseen), "zh"), []);
  assert.deepEqual(wordingNotices(pageText(unseen.replace("采购服务", "&#19968;站式采购服务")), "zh"), ["文案里有不建议的写法：一站式"]);
  assert.deepEqual(wordingNotices(slidesText("<!-- 一站式 -->\n# 采购服务\n\nhttps://example.com/unlock\n\n???\n打造"), "zh"), []);
});

const HEADLINE = "一站式采购服务";
const NOTICE = ["文案里有不建议的写法：一站式"];
const end: StreamEnd = { stop: "complete", usage: null };
const cut: StreamEnd = { stop: "truncated", usage: null };
const html = (h1: string, p: string) => `<!DOCTYPE html><html lang="zh-CN"><head><title>采购</title></head><body><h1>${h1}</h1><p>${p}</p></body></html>`;

let who: { org: typeof orgs.$inferSelect; user: typeof users.$inferSelect & { email: string }; member: typeof members.$inferSelect; tokenId: string };
before(async () => {
  await migrated();
  const [user] = await db.insert(users).values({ email: "a@example.com" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  const [member] = await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" }).returning();
  who = { org, user: { ...user, email: "a@example.com" }, member, tokenId: "t" };
});

const newDeck = async (kind: "slides" | "page") => (await db.insert(decks).values({ orgId: who.org.id, ownerId: who.user.id, kind, title: "采购", lang: "zh-CN" }).returning())[0];
const stored = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
/** The notices kept with the last reply, which the studio shows after a reload. */
const kept = async (id: string) => (await db.select({ notices: deckMessages.notices }).from(deckMessages)
  .where(and(eq(deckMessages.deckId, id), eq(deckMessages.role, "assistant"))).orderBy(desc(deckMessages.createdAt)).limit(1))[0].notices;

test("slides: the words asked for stay through a retry, a continued answer and a change to another slide, and the notice names them", async () => {
  const { id } = await newDeck("slides");
  const turn = async (calls: (string | StreamEnd)[][], slideIndex: number | null) => {
    const deck = await stored(id);
    const r = await runTurn({
      deck, org: who.org, userId: who.user.id, turnId: "m", message: `标题就用“${HEADLINE}”`, slideIndex, uiLang: "zh", slides: reportSlides(deck.markdown), page: true,
      stored: [], data: { values: {}, charts: {} }, sources: [], mayAsk: true, signal: new AbortController().signal,
    }, { stream: async function* () { yield* calls.shift()!; }, save: saveTurn, reply: saveReply, log: async () => {}, cards: async () => [], whyNotStart: async () => null, charge: async () => null });
    assert.ok(r.status === "saved");
    return r;
  };
  const first = await turn([
    ["<data>{broken</data>", end],
    [`<slide>\n# ${HEADLINE}\n</slide><slide>\n## 半`, cut],
    ["<slide>\n## 我们做什么\n</slide><reply-lang>zh-CN</reply-lang><reply>好了</reply>", end],
  ], null);
  assert.deepEqual(reportSlides(first.markdown), [`# ${HEADLINE}`, "## 我们做什么"]);
  assert.deepEqual([first.notices, await kept(id)], [NOTICE, NOTICE]);

  const other = await turn([['<slide replace="2">\n## 我们卖阀门\n</slide><reply-lang>zh-CN</reply-lang><reply>改了第 2 页</reply>', end]], 1);
  assert.deepEqual(reportSlides(other.markdown), [`# ${HEADLINE}`, "## 我们卖阀门"]);
  assert.deepEqual([other.notices, await kept(id)], [[], null]);
});

test("a free page: the words asked for stay through the draft, a small change and a full rewrite, and the notice names them", async () => {
  const { id } = await newDeck("page");
  const turn = async (io: Partial<PageTurnIo>) => {
    const r = await runPageTurn({
      deck: await stored(id), userId: who.user.id, turnId: "m", read: { files: 0, read: 0 }, message: `标题就用“${HEADLINE}”`, replyContext: { earlier: [], uiLang: "zh" }, author: { kind: "company", name: "Kaiyue" },
      attachments: [], signal: new AbortController().signal, onEvent: () => {},
    }, {
      draft: async function* () { assert.fail("draft"); }, rewrite: async function* () { assert.fail("rewrite"); }, edit: async () => assert.fail("edit"),
      resolveImages: async (x) => ({ html: x.html, generated: 0, uploaded: 0, leftover: 0, over: 0, failed: 0, used: [] }),
      save: createPageVersion, reply: saveReply, acquire: async () => true, release: async () => {}, log: async () => {}, cards: async () => [], whyNotStart: async () => null, charge: async () => null, current: currentPageVersion,
      holder: async () => null, clock: { now: Date.now, deadline: () => new AbortController().signal }, ...io,
    });
    assert.ok(r.status === "saved");
    assert.deepEqual([r.notices, await kept(id)], [NOTICE, NOTICE]);
    return (await currentPageVersion(id))!.html;
  };
  const reply = "<reply-lang>zh-CN</reply-lang><reply>好了</reply>";
  assert.equal(await turn({ draft: async function* () { yield html(HEADLINE, "阀门") + reply; yield end; } }), html(HEADLINE, "阀门"));
  assert.equal(await turn({ edit: async () => ({ mode: "patch", edits: [{ find: "阀门", replace: "水泵" }], reply: "好了", replyLang: "zh-CN", usage: null }) }), html(HEADLINE, "水泵"));
  assert.equal(await turn({
    edit: async () => ({ mode: "rewrite", reply: "", usage: null }), rewrite: async function* () { yield html(HEADLINE, "管件") + reply; yield end; },
  }), html(HEADLINE, "管件"));
});

for (const kind of ["slides", "page"] as const) test(`the connector, ${kind}: creating, changing and reading a page all tell Claude which words it has, and change none`, async () => {
  const call = async (name: string, args: unknown) => {
    const { result } = await answer({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, who, () => {}) as { result: { isError?: boolean; content: { text: string }[] } };
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const content = (h1: string) => (kind === "page" ? { html: html(h1, "阀门") } : { slides: [`# ${h1}`, "## 阀门"] });
  const said = ["The text has wording we advise against: 一站式"];
  const made = await call("create_page", { kind, title: "采购", ...content(HEADLINE) });
  assert.deepEqual(made.notices, said);
  const read = await call("read_page", { id: made.id });
  assert.deepEqual(read.notices, said);
  assert.ok(JSON.stringify(read.html ?? read.slides).includes(HEADLINE));
  const changed = await call("update_page", { id: made.id, revision: made.revision, ...content(`${HEADLINE}，2026`) });
  assert.deepEqual(changed.notices, said);
  const plain = await call("update_page", { id: made.id, revision: changed.revision, ...content("采购服务") });
  assert.equal("notices" in plain, false);
  assert.equal("notices" in (await call("read_page", { id: made.id })), false);
  assert.equal((await db.select().from(deckVersions).where(eq(deckVersions.deckId, made.id))).length, 3);
});
