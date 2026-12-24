// The AI cannot be used because of the site itself (no credit, a refused key, no such model, no key) or for another
// reason: what the person reads, what everyone else is told meanwhile, and that it stops when the AI works again. Whole
// turns through the real routes; a server in this process plays the provider and refuses as OpenRouter documents it.
import { ask, call, GOOD, model, project, routes, turn, viewer, who, type Refusal } from "../test-turns";
import { actAs, form } from "../test-session";
import test, { beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { I18nProvider } from "@/components/i18n";
import { db } from "../db";
import { decks, deckTranslations, generations, knowledgeFiles, members, orgs, users } from "../db/schema";
import { eq, sql } from "drizzle-orm";
import { sentence, type Message } from "../i18n/errors";

const SITE = { zh: "目前官网有问题，请联系技术支持", en: "There's a problem with our website right now. Please contact technical support." };
const AGAIN = { zh: "上次没有完成，请再试一次", en: "This didn't finish last time. Please try again." };
const UNCLEAR = { zh: "请改一下内容再试。如果还是不行，请联系技术支持。", en: "Please change the content and try again. If it still doesn't work, please contact technical support." };
const MINUTE = 60_000;
const logged: string[] = [];
beforeEach(async () => {
  model.refuse = null;
  model.answer = GOOD.slides;
  logged.length = 0;
  mock.method(console, "error", (...a: unknown[]) => { logged.push(a.join(" ")); });
  await db.delete(generations);
  await db.delete(knowledgeFiles);
});
afterEach(() => mock.restoreAll());

const client = () => import("./client");
const state = async () => (await client()).aiState();

/** What each way of calling the AI tells the person: slides are streamed, a translation is one answer. */
const WAYS = {
  slides: async () => {
    const { events } = await turn("slides", await project("slides"));
    const failed = /event: error\ndata: (.*)/.exec(events);
    return failed ? (JSON.parse(failed[1]) as { message: Message }).message : null;
  },
  page: async () => {
    const { events } = await turn("page", await project("page"));
    const failed = /event: error\ndata: (.*)/.exec(events);
    return failed ? (JSON.parse(failed[1]) as { message: Message }).message : null;
  },
  translation: async () => {
    const { translateMarkdown } = await import("./translate");
    model.plain = { segments: [] };
    try {
      await translateMarkdown({ orgId: who().org.id, deckId: await project("slides"), userId: who().user.id, markdown: "# 报价\n", from: "zh-CN", to: "en" });
      return null;
    } catch (e) { return (e as { said: Message }).said; }
  },
};
const said = (limit_source: string, more = {}) => ({ metadata: { limit_source, ...more } });
const NO_CREDIT: Refusal = { status: 402 };

const OURS: Record<string, Refusal> = {
  "401, the key is refused": { status: 401 },
  "402 without a reason": NO_CREDIT,
  "402, the account is empty": { status: 402, error: said("openrouter_credits") },
  "402, the key's limit is used up": { status: 402, error: said("openrouter_key_limit") },
  "402, less is left than this one request may cost": { status: 402, error: said("openrouter_in_flight_budget", { reason: "weight_exceeds_budget" }) },
  "403, the workspace's budget is used up": { status: 403, error: said("openrouter_workspace_budget") },
  "403, a guardrail's budget is used up": { status: 403, error: said("openrouter_guardrail_budget") },
  "403, the key's limit is used up": { status: 403, error: said("openrouter_key_limit") },
  "404, no such model": { status: 404, error: { metadata: { error_type: "not_found" } } },
};
const NOT_OURS: Record<string, [Refusal, Message["code"]]> = {
  "402, other requests hold the credit": [{ status: 402, error: said("openrouter_in_flight_budget", { reason: "in_flight_budget_exhausted" }) }, "ai.busy"],
  "402 that says when to come back": [{ status: 402, headers: { "retry-after": "5" } }, "ai.busy"],
  "403, the input was flagged": [{ status: 403, error: { metadata: { reasons: ["violence"], flagged_input: "PROVIDER-WORDS" } } }, "ai.refused"],
  "403, a guardrail found a pattern": [{ status: 403, error: { metadata: { patterns: ["x"] } } }, "ai.refused"],
  "403, the content breaks a policy": [{ status: 403, error: { metadata: { error_type: "content_policy_violation" } } }, "ai.refused"],
  "403, the model refused": [{ status: 403, error: { metadata: { error_type: "refusal" } } }, "ai.refused"],
  "403, a missing permission or a guardrail, which reads the same": [{ status: 403, error: { metadata: { error_type: "permission_denied" } } }, "ai.notAllowed"],
  "403 without a reason": [{ status: 403 }, "ai.notAllowed"],
  "404, a picture that is not there": [{ status: 404, error: { metadata: { error_type: "image_not_found" } } }, "ai.notAllowed"],
  "429, a rate limit": [{ status: 429 }, "ai.busy"],
  "400, too long": [{ status: 400 }, "ai.rejected"],
};

for (const [way, asks] of Object.entries(WAYS)) for (const late of [false, true]) {
  const when = late ? "in an answer that began with 200" : "with its status";
  test(`${way}, refused ${when}: the site's own reasons read as one sentence, with nothing of the provider`, async () => {
    const wrong: string[] = [];
    for (const [name, refusal] of Object.entries(OURS)) {
      await db.delete(generations);
      model.refuse = { ...refusal, late: late && !refusal.headers };
      const message = await asks();
      if (message?.code !== "ai.unavailable" || (await state()) !== "down") wrong.push(`${name}: ${message?.code}`);
      else {
        assert.deepEqual([sentence("zh", message), sentence("en", message)], [SITE.zh, SITE.en]);
        assert.doesNotMatch(JSON.stringify(await db.select().from(generations)) + logged.join(), /PROVIDER-WORDS|sk-or/);
      }
    }
    assert.deepEqual(wrong, []);
  });
  test(`${way}, refused ${when}: anything else keeps its own sentence, and nobody else is told anything`, async () => {
    const wrong: string[] = [];
    for (const [name, [refusal, code]] of Object.entries(NOT_OURS)) {
      await db.delete(generations);
      if (late && refusal.headers) continue; // the header comes with the status or not at all
      model.refuse = { ...refusal, late };
      const message = await asks();
      if (message?.code !== code || (await state()) !== "ok") wrong.push(`${name}: ${message?.code}`);
    }
    assert.deepEqual(wrong, []);
  });
}

test("the sentence has none of the words that are for the operator", () => {
  for (const s of [SITE, AGAIN, UNCLEAR].flatMap((s) => Object.values(s))) assert.doesNotMatch(s, /续费|充值|余额|额度|密钥|OpenRouter|credit|balance|\bkey\b|\bAPI\b/i);
});

// ---------- what everyone else is told ----------

/** Every string in what a server component returned, client components left closed; the home page's box is drawn, with whether it may send. */
function shown(node: ReactNode, out: string[] = []): string[] {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((n) => shown(n, out));
  else if (isValidElement(node)) for (const [name, value] of Object.entries(node.props as Record<string, unknown>)) {
    if (name === "aiAvailable") out.push(`may send:${value}`, renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(I18nProvider, { lang: "zh" } as never, node))));
    else if (name !== "className" && (isValidElement(value) || Array.isArray(value) || name === "children")) shown(value as ReactNode, out);
  }
  return out;
}
const inside = async <T>(run: () => Promise<T>, as = who().user.id) => (await actAs(as, run, { cookies: { "webdeck-lang": "zh", lang: "zh" } })).value!;
const home = (as?: string) => inside(async () => shown(await (await import("../../app/(admin)/home/page")).default({ searchParams: Promise.resolve({}) })).join("\n"), as);
const knowledge = (as?: string) => inside(async () => shown(await (await import("../../app/(admin)/knowledge/page")).default({ searchParams: Promise.resolve({}) })).join("\n"), as);
const row = async (over: Partial<typeof generations.$inferInsert>) => {
  const { MODEL } = await client();
  await db.insert(generations).values({ orgId: who().org.id, kind: "report", status: "ok", model: MODEL, ...over }); // kind-audit:ok
};
/** Half an hour goes by in which nobody tries. */
const halfAnHourLater = async () => {
  const { deckMessages } = await import("../db/schema");
  for (const table of [generations, deckMessages]) await db.update(table).set({ createdAt: sql`${table.createdAt} - interval '31 minutes'` });
};
const failedRow = (over: Partial<typeof generations.$inferInsert> = {}) => row({ status: "failed", error: { code: "ai.unavailable" }, ...over });

const LOCKED = /AI 暂时用不了，现在不能生成/;

test("after a failure the knowledge base says so until the next success; the home page says nothing and lets one send", async () => {
  const before = await home();
  assert.match(before, /may send:true/);
  model.refuse = NO_CREDIT;
  await WAYS.slides();
  const page = await home();
  assert.match(page, /may send:true[^]*<textarea/);
  assert.doesNotMatch(page, /官网|用不了|写不了|note-warn/);
  assert.match(await knowledge(), /AI 暂时用不了.*请联系技术支持/);
  model.refuse = null;
  assert.equal(await WAYS.slides(), null);
  assert.doesNotMatch(await knowledge(), /AI 暂时用不了/);
});

test("the last clear result counts, for half an hour, for everyone, and for the model that writes text only", async () => {
  const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);
  const { IMAGE_MODEL } = await client();
  await failedRow({ createdAt: ago(29) });
  assert.equal(await state(), "down");
  await row({ status: "failed", error: { code: "ai.busy" } });
  await row({ status: "failed", error: { code: "ai.interrupted" } });
  assert.equal(await state(), "down", "a busy or lost call says nothing about the site");
  await row({ createdAt: ago(28) });
  assert.equal(await state(), "ok", "a later success");
  await db.delete(generations);
  await failedRow({ createdAt: ago(31) });
  assert.equal(await state(), "ok", "nobody tried for half an hour");
  await failedRow({ model: IMAGE_MODEL });
  assert.equal(await state(), "ok", "the model that draws");
});

test("a refusal that does not say why stays with the person it happened to: nobody else is told, and it does not end a notice either", async () => {
  const [{ id: stranger }] = await db.insert(users).values({ email: "c@example.com" }).returning();
  const [theirs] = await db.insert(orgs).values({ name: "Other", slug: "other" }).returning();
  await db.insert(members).values({ orgId: theirs.id, userId: stranger, role: "admin" });
  const [file] = await db.insert(knowledgeFiles).values({ orgId: who().org.id, name: "a.txt", kind: "text", purpose: "report", status: "ready", uploadedBy: who().user.id } as typeof knowledgeFiles.$inferInsert).returning();
  const id = await project("slides", file.id);
  const { deckMessages } = await import("../db/schema");
  model.refuse = { status: 403, error: { metadata: { error_type: "permission_denied" } } };
  const { text } = await ask(routes().slides, id, { message: "给客户做一份报价", attachments: [file.id], retryOf: null });
  const { message } = JSON.parse(/event: error\ndata: (.*)/.exec(text)![1]) as { message: Message };
  assert.deepEqual([sentence("zh", message), sentence("en", message)], [UNCLEAR.zh, UNCLEAR.en]);
  const [kept] = await db.select().from(deckMessages).where(eq(deckMessages.deckId, id));
  assert.deepEqual([kept.content, kept.attachments], ["给客户做一份报价", [file.id]]);
  for (const person of [stranger, viewer(), who().user.id]) assert.doesNotMatch(await knowledge(person), /AI 暂时用不了/);
  model.refuse = NO_CREDIT;
  await WAYS.slides();
  model.refuse = { status: 403 };
  await WAYS.slides();
  assert.match(await knowledge(stranger), /AI 暂时用不了/, "the site's own problem is not over");
});

test("what was done without the AI does not count as the AI working: a price list, a generation that only began", async () => {
  await failedRow();
  const [file] = await db.insert(knowledgeFiles).values({ orgId: who().org.id, name: "价目表.xlsx", kind: "xlsx", purpose: "knowledge", pages: [{ page: 1, text: "型号\t价格\nA1\t3" }] } as typeof knowledgeFiles.$inferInsert).returning();
  await (await import("./extract")).extractCardsForFile(file.id);
  assert.equal((await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.id, file.id)))[0].status, "ready");
  await call("generate_page", { instruction: "做一份报价" }, () => {});
  assert.equal(await state(), "down");
});

test("without a key the answer is there at once, whatever the last results were", async () => {
  await row({});
  const key = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    assert.equal(await state(), "unconfigured");
    const page = await home();
    assert.match(page, /may send:false/);
    assert.match(page, LOCKED);
    mock.method(db, "select", () => { throw new Error("the database was asked"); });
    assert.equal(await state(), "unconfigured");
  } finally { process.env.OPENAI_API_KEY = key; }
});

/** Fails a wait that would otherwise hold the whole run. */
const soon = <T>(p: Promise<T>) => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("still waiting after 5 seconds")), 5000); })]).finally(() => clearTimeout(timer));
};

test("when the records cannot be read, or not soon, pages open as if nothing were wrong", async () => {
  await failedRow();
  for (const result of [() => Promise.reject(new Error("PROVIDER-WORDS")), () => new Promise(() => {})]) {
    const chain: Record<string, unknown> = { then: (yes: () => void, no: () => void) => result().then(yes, no) };
    for (const step of ["from", "crossJoinLateral", "orderBy", "limit", "where", "as"]) chain[step] = () => chain;
    const real = db.select.bind(db);
    // only the question about the AI fails; it is the one that is asked first and names the status alone
    const select = mock.method(db, "select", ((fields?: Record<string, unknown>) => (fields && "status" in fields && Object.keys(fields).length <= 2 ? chain : real(fields as never))) as never);
    try {
      logged.length = 0;
      assert.match(await soon(home()), /may send:true/);
      assert.doesNotMatch(logged.join(), /AI state/, "the home page does not ask");
      assert.equal(await soon(state()), "ok");
      assert.doesNotMatch(await soon(knowledge()), /AI 暂时用不了/);
      assert.match(logged.join(), /AI state/);
      assert.doesNotMatch(logged.join(), /PROVIDER-WORDS/);
    } finally { select.mock.restore(); }
  }
});

// ---------- failures from before, read again ----------

test("a file that failed for the site's reason says so while it lasts, and to try again afterwards; other reasons stay", async () => {
  const file = (name: string, error: Message) => ({ orgId: who().org.id, name, kind: "pdf", purpose: "knowledge", status: "failed", error }) as typeof knowledgeFiles.$inferInsert;
  await db.insert(knowledgeFiles).values([file("a.pdf", { code: "ai.unavailable" }), file("b.pdf", { code: "ai.refused" }), file("c.pdf", { code: "ai.notAllowed" })]);
  await failedRow();
  const refused = sentence("zh", { code: "ai.refused" });
  let page = await knowledge();
  assert.ok(page.includes(SITE.zh) && page.includes(refused) && page.includes(UNCLEAR.zh) && !page.includes(AGAIN.zh));
  await row({});
  page = await knowledge();
  assert.ok(page.includes(AGAIN.zh) && page.includes(refused) && page.includes(UNCLEAR.zh) && !page.includes(SITE.zh));
  assert.ok(page.includes("重新抽取"));
  await failedRow();
  assert.ok((await knowledge()).includes(SITE.zh));
  await halfAnHourLater();
  page = await knowledge();
  assert.ok(page.includes(AGAIN.zh) && !page.includes(SITE.zh));
});

test("a translation that failed reads the same way when its address is opened again", async () => {
  const id = await project("slides");
  await db.update(decks).set({ title: "报价" }).where(eq(decks.id, id));
  const { translateSlides } = await import("../../app/(admin)/slides/actions");
  const { TranslationsPanel } = await import("../../app/(studio)/slides/[id]/translations-panel");
  const { errorInUrl } = await import("../i18n/errors");
  model.refuse = NO_CREDIT;
  const { to } = await actAs(who().user.id, () => translateSlides(form({ id, lang: "en" })));
  const [deck] = await db.select().from(decks).where(eq(decks.id, id));
  const panel = () => inside(async () => shown(await TranslationsPanel({ deck, pub: null, translations: [], publishedLangs: [], msg: { error: errorInUrl(to!.searchParams.get("error")!) } })).join("\n"));
  const again = async () => { const now = await panel(); return now.includes(`翻译失败：${AGAIN.zh}`) && !now.includes(SITE.zh); };
  assert.match(await panel(), new RegExp(`翻译失败：${SITE.zh}`));
  await row({});
  assert.ok(await again(), "it works again");
  await db.delete(generations).where(eq(generations.status, "ok"));
  assert.ok(!await again());
  await halfAnHourLater();
  assert.ok(await again(), "nobody tried for half an hour");
  assert.equal((await db.select().from(deckTranslations)).length, 0);
});

test("the connector says why a page was not written, and once the AI works that it can be tried again", async () => {
  model.refuse = NO_CREDIT;
  const work: (() => Promise<void>)[] = [];
  const { id } = await call("generate_page", { instruction: "做一份报价" }, (w) => { work.push(w); });
  await work[0]();
  assert.equal((await call("read_page", { id })).error, SITE.en);
  await row({});
  assert.equal((await call("read_page", { id })).error, AGAIN.en);
  await db.delete(generations).where(eq(generations.status, "ok"));
  await failedRow();
  assert.equal((await call("read_page", { id })).error, SITE.en);
  await halfAnHourLater();
  assert.equal((await call("read_page", { id })).error, AGAIN.en);
});

test("what was asked stays in the conversation, with its file, and is replaced by the retry", async () => {
  const [file] = await db.insert(knowledgeFiles).values({ orgId: who().org.id, name: "a.txt", kind: "text", purpose: "report", status: "ready", uploadedBy: who().user.id } as typeof knowledgeFiles.$inferInsert).returning();
  const id = await project("slides", file.id);
  const { deckMessages } = await import("../db/schema");
  const messages = () => db.select().from(deckMessages).where(eq(deckMessages.deckId, id));
  model.refuse = NO_CREDIT;
  await ask(routes().slides, id, { message: "给客户做一份报价", attachments: [file.id], retryOf: null });
  const [kept, ...none] = await messages();
  assert.deepEqual([none.length, kept.content, kept.attachments], [0, "给客户做一份报价", [file.id]]);
  model.refuse = null;
  await ask(routes().slides, id, { message: kept.content, attachments: kept.attachments, retryOf: kept.id });
  assert.deepEqual((await messages()).map((m) => m.role).sort(), ["assistant", "user"]);
});
