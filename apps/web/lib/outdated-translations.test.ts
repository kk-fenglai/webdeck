// Which languages a link serves after the original changed: those translated from it, and the pages readers already had.
import { call, model, project, translates, who } from "./test-turns";
import { actAs, form, shown } from "./test-session";
import test from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { decks, deckTranslations, deckValues, deckVersions, publicationLangs, publications } from "./db/schema";

const TEXT = "# 报价甲\n\n单价 {{v:price}}，交期 30 天\n\n---\n\n## 第二页\n\n原文乙\n\n```\n代码丁\n```\n\n???\n备注丙\n";
const NEW = TEXT.replace("报价甲", "报价新");
const WITHOUT_PRICE = TEXT.replace("{{v:price}}", "面议");
const GERMAN = "# Das Angebot für Ihre Filialen in Deutschland\n\nWir liefern die Flaschen innerhalb von vier Wochen, der Preis ist {{v:price}} pro Stück und gilt für alle Farben.\n";

const me = <T,>(run: () => Promise<T>, lang = "zh") => actAs(who().user.id, run, { cookies: { lang } });
const read = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
const link = async (id: string) => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];
const put = (id: string, markdown: string) => db.update(decks).set({ markdown }).where(eq(decks.id, id));
const row = async (id: string, lang = "de") => (await db.select().from(publicationLangs).where(and(eq(publicationLangs.publicationId, (await link(id)).id), eq(publicationLangs.lang, lang))))[0];
/** The stored page is the very one it was. Its text is too long for a failed comparison to print. */
const unchanged = async (id: string, was: typeof publicationLangs.$inferSelect) => {
  const now = await row(id);
  assert.ok(now, "the page is gone");
  assert.deepEqual({ ...now, html: "" }, { ...was, html: "" });
  assert.ok(now.html === was.html, "the page is another");
};
const priceIs = (id: string, value: number) => db.update(deckValues).set({ data: { key: "price", label: "单价", value, unit: "USD", source: null, edited: null } }).where(and(eq(deckValues.deckId, id), eq(deckValues.key, "price")));
const acts = () => import("../app/(admin)/slides/actions");
async function translate(id: string, lang = "de") {
  translates((t) => `${lang.toUpperCase()} ${t}`);
  const { to } = await me(async () => (await acts()).translateSlides(form({ id, lang })));
  assert.equal(to!.searchParams.get("done"), lang, String(to));
}
async function publish(id: string, settings = {}) {
  const { publishReportAs } = await import("./slides/publishing");
  return (await publishReportAs(who().user.id, who().org, await read(id), settings)).outcome;
}
const push = async (id: string) => (await me(async () => (await acts()).republishSlidesLanguages(form({ id })))).to!.searchParams.get("done");
const revoke = async (id: string) => (await import("./publish")).revokePublication(id);
async function draft(markdown = TEXT) {
  const id = await project("slides");
  await put(id, markdown);
  await db.insert(deckValues).values({ deckId: id, key: "price", data: { key: "price", label: "单价", value: 2, unit: "USD", source: null, edited: null } });
  return id;
}
/** Published with TEXT and a price of 2, and `langs` with it. */
async function live(langs = ["de"]) {
  const id = await draft();
  for (const lang of langs) await translate(id, lang);
  await publish(id);
  for (const lang of langs) assert.equal((await see(id, lang)).lang, lang);
  return id;
}
/** What a reader who asks for `lang` gets: the language, the heading, the price and the theme. */
async function see(id: string, lang: string) {
  const [{ loadPublication }, { slidesPage }] = await Promise.all([import("./publish"), import("./reader-page")]);
  const page = await slidesPage((await loadPublication((await link(id)).slug))!, { want: { param: lang, cookie: undefined, header: null }, email: null, visit: null });
  const html = page.html.match(/srcdoc="([^"]*)"/)![1].replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const words = html.replace(/<(script|style|head)\b[^]*?<\/\1>/g, " ").replace(/<!--[^]*?-->|<[^>]+>/g, "").replace(/\s+/g, " ");
  return { lang: page.lang, html, words, theme: html.match(/data-theme="([^"]*)"/)?.[1], head: words.match(/报价[甲新]/)?.[0], price: words.match(/单价 ?(.*?)，/)?.[1]?.replace(/[^\d.面议]/g, "") };
}
const says = async (id: string, lang: string) => { const s = await see(id, lang); return s.lang === lang ? `${s.head} ${s.price}` : `none, ${s.lang} instead`; };
const NOT_LIVE = "none, zh-CN instead";
/** The languages window, and the publish window, as the studio's page draws them. */
async function windows(id: string, { done, lang = "zh" }: { done?: string; lang?: string } = {}) {
  const [{ TranslationsPanel }, { PublishPanel }, { outdatedLangs }] = await Promise.all([import("../app/(studio)/slides/[id]/translations-panel"), import("../app/(studio)/slides/[id]/publish-panel"), import("./slides/translations")]);
  const deck = await read(id), pub = (await link(id)) ?? null;
  const translations = await db.select().from(deckTranslations).where(eq(deckTranslations.deckId, id)).orderBy(deckTranslations.lang);
  const publishedLangs = pub ? await db.select().from(publicationLangs).where(eq(publicationLangs.publicationId, pub.id)) : [];
  const [version] = pub && !pub.revokedAt ? await db.select().from(deckVersions).where(eq(deckVersions.id, pub.versionId)) : [];
  const { value } = await me(async () => ({
    languages: shown(await TranslationsPanel({ deck, pub, translations, pages: publishedLangs, liveMarkdown: version?.markdown ?? null, msg: { done, error: null } })).join("\n"),
    publish: shown(await PublishPanel({ deck, pub, outdated: true, placeholders: { total: 0, pages: [] }, published: undefined, canManage: true, actions: { publish: async () => ({}) as never, save: async () => ({}) as never, revoke: async () => {} }, languages: outdatedLangs(translations, deck.markdown, version ? publishedLangs.map((l) => l.lang) : []) })).join("\n"),
  }), lang);
  return value!;
}
/** Whether a button or a mark of this name is there: the rules under the list name them too, within a sentence. */
const has = (window: string, name: string) => window.split("\n").includes(name);
const PUSH = "把语言版本同步到线上链接", OLD = "需要同步翻译";

test("a translation of another text than the published one leaves the language's page as readers had it, words and numbers", async () => {
  const id = await live(), was = await row(id);
  await put(id, NEW);
  await translate(id);
  await put(id, TEXT);
  await priceIs(id, 3);
  await publish(id);
  await unchanged(id, was);
  assert.equal(await says(id, "de"), "报价甲 2");
  assert.equal(await says(id, "zh-CN"), "报价甲 3");
});

test("a translation of another text does not go live for the first time", async () => {
  const id = await draft(NEW);
  await translate(id);
  await put(id, TEXT);
  await publish(id);
  assert.equal(await says(id, "de"), NOT_LIVE);
  assert.equal(await row(id), undefined);
  await translate(id, "fr");
  await put(id, NEW);
  await publish(id);
  assert.equal(await says(id, "de"), "报价新 2", "the text it was made from is the one published now");
  assert.equal(await says(id, "fr"), NOT_LIVE);
});

test("a number the original no longer uses does not change on the page that stays", async () => {
  const id = await live(), was = await row(id);
  await priceIs(id, 3);
  await put(id, WITHOUT_PRICE);
  await publish(id);
  await unchanged(id, was);
  assert.equal(await says(id, "de"), "报价甲 2");
  assert.equal(await says(id, "zh-CN"), "报价甲 面议");
});

test("numbers, blank lines and spaces around a line do not make a translation outdated", async () => {
  const id = await live();
  await priceIs(id, 3);
  await publish(id);
  assert.equal(await says(id, "de"), "报价甲 3");
  await priceIs(id, 4);
  await put(id, TEXT.replace("\n\n原文乙", "\r\n\r\n\r\n 原文乙 "));
  await publish(id);
  assert.equal(await says(id, "de"), "报价甲 4");
});

test("after the link was withdrawn, only a translation of the published text comes back", async () => {
  const match = await live();
  await revoke(match);
  await publish(match);
  assert.equal(await says(match, "de"), "报价甲 2");
  const changed = await live();
  await revoke(changed);
  await put(changed, NEW);
  await publish(changed);
  assert.equal(await says(changed, "de"), NOT_LIVE);
  const stayed = await live();
  await put(stayed, NEW);
  await publish(stayed);
  assert.equal(await says(stayed, "de"), "报价甲 2");
  await revoke(stayed);
  await publish(stayed);
  assert.equal(await says(stayed, "de"), NOT_LIVE);
});

test("a link that ended and is given more time was not withdrawn: the page stays", async () => {
  const id = await live(), was = await row(id);
  await db.update(publications).set({ expiresAt: new Date(Date.now() - 864e5) }).where(eq(publications.deckId, id));
  await put(id, NEW);
  await publish(id, { expiresAt: new Date(Date.now() + 864e5) });
  await unchanged(id, was);
  assert.equal(await says(id, "zh-CN"), "报价新 2");
});

test("each language goes by its own translation", async () => {
  const id = await live(["de", "fr"]), was = await row(id);
  await put(id, NEW);
  await translate(id, "fr");
  await publish(id);
  await unchanged(id, was);
  assert.equal(await says(id, "fr"), "报价新 2");
});

test("an original that changes while it is being translated", async () => {
  const id = await live(), was = await row(id);
  let changed: Promise<unknown> | undefined;
  translates((t) => { changed ??= put(id, NEW).then(() => 0); return `DE ${t}`; });
  await me(async () => (await acts()).translateSlides(form({ id, lang: "de" })));
  await changed;
  assert.ok(has((await windows(id)).languages, OLD));
  await publish(id);
  await unchanged(id, was);
});

test("a language that was the original's, or whose translation was deleted, does not stay", async () => {
  const id = await live();
  await put(id, GERMAN);
  await publish(id);
  await put(id, NEW);
  await publish(id);
  assert.equal(await says(id, "de"), NOT_LIVE);
  const gone = await live();
  await me(async () => (await acts()).removeSlidesTranslation(form({ id: gone, lang: "de" })));
  assert.equal(await says(gone, "de"), "报价甲 2", "until the next publish");
  await publish(gone);
  assert.equal(await says(gone, "de"), NOT_LIVE);
});

test("publishing again says whether readers get anything new", async () => {
  const id = await live();
  await put(id, NEW);
  assert.equal(await publish(id), "new");
  assert.equal(await publish(id), "same");
  await translate(id);
  assert.equal(await publish(id), "updated");
  assert.equal(await says(id, "de"), "报价新 2");
  assert.equal(await publish(id), "same");
});

test("a page that stays shows nothing the data has since been given", async () => {
  const id = await draft(TEXT.replace("原文乙", "原文乙 {{v:later}}"));
  await translate(id);
  await publish(id);
  await db.insert(deckValues).values({ deckId: id, key: "later", data: { key: "later", label: "后来的名字", value: 0.77, unit: "USD", source: null, edited: null } });
  await put(id, NEW);
  await publish(id);
  const { html, lang } = await see(id, "de");
  assert.equal(lang, "de");
  assert.ok(!html.includes("后来的名字") && !html.includes("0.77"));
});

// How the version of the site before source_markdown writes a translation: it knows nothing of the column.
const BEFORE: Record<string, (id: string) => Promise<unknown>> = {
  "translated before the column was there": (id) => db.update(deckTranslations).set({ sourceMarkdown: null, sourceVersionId: null }).where(eq(deckTranslations.deckId, id)),
  "translated again by the version before, from a saved version": async (id) => { const { currentVersionId } = await read(id); assert.ok(currentVersionId); await db.update(deckTranslations).set({ markdown: "# DE 报价新\n", sourceVersionId: currentVersionId, stale: false }).where(eq(deckTranslations.deckId, id)); },
  "translated again by the version before, never saved as a version": (id) => db.update(deckTranslations).set({ markdown: "# DE 报价新\n", sourceVersionId: null, stale: false }).where(eq(deckTranslations.deckId, id)),
};
for (const [name, write] of Object.entries(BEFORE)) test(`${name}: outdated until it is translated again`, async () => {
  const id = await live(), was = await row(id);
  await write(id);
  await priceIs(id, 3);
  assert.ok(has((await windows(id)).languages, OLD));
  await publish(id);
  await unchanged(id, was);
  await translate(id);
  assert.ok(!has((await windows(id)).languages, OLD));
  await publish(id);
  assert.equal(await says(id, "de"), "报价甲 3");
  const first = await draft();
  await publish(first);
  await translate(first);
  await write(first);
  await publish(first);
  assert.equal(await says(first, "de"), NOT_LIVE);
  assert.equal(await push(first), "published");
  assert.equal(await says(first, "de"), NOT_LIVE);
});

test("the languages window marks a translation as outdated for as long as the original is another", async () => {
  const id = await draft();
  await translate(id);
  const marked = async () => has((await windows(id)).languages, OLD);
  assert.ok(!(await marked()));
  const [first, second] = TEXT.split("\n\n---\n\n");
  for (const changed of [NEW, TEXT.replace("备注丙", "备注新"), TEXT.replace("代码丁", "代码新"), `${second}\n\n---\n\n${first}`]) {
    await put(id, changed);
    assert.ok(await marked(), changed);
    await publish(id);
    assert.ok(await marked(), `published: ${changed}`);
    await put(id, TEXT);
    assert.ok(!(await marked()), "changed back");
    await publish(id);
    assert.ok(!(await marked()), "changed back and published");
  }
});

test("translating every outdated language takes those the window marks", async () => {
  const id = await live(["de", "fr"]);
  await put(id, NEW);
  await translate(id, "fr");
  assert.ok(has((await windows(id)).languages, "一键同步 1 个过期版本"));
  translates((t) => `AGAIN ${t}`);
  await me(async () => (await acts()).translateAllStaleSlides(form({ id })));
  const words = Object.fromEntries((await db.select().from(deckTranslations).where(eq(deckTranslations.deckId, id))).map((t) => [t.lang, t.markdown]));
  assert.ok(words.de.includes("AGAIN") && !words.fr.includes("AGAIN"));
  assert.ok(!/^一键同步 /m.test((await windows(id)).languages));
});

test("pushing takes live only what was translated from the live original, with its numbers and its theme", async () => {
  const id = await live(), was = await row(id);
  await put(id, NEW);
  await priceIs(id, 3);
  await translate(id);
  await translate(id, "fr");
  await push(id);
  await unchanged(id, was);
  assert.equal(await says(id, "fr"), NOT_LIVE);
  await put(id, TEXT);
  await db.update(decks).set({ theme: "monochrome" }).where(eq(decks.id, id));
  await translate(id, "fr");
  await push(id);
  assert.equal(await says(id, "fr"), "报价甲 2");
  const { theme } = await see(id, "zh-CN");
  assert.notEqual(theme, "monochrome");
  assert.equal((await see(id, "fr")).theme, theme);
  await unchanged(id, was);
});

test("pushing to a link that was withdrawn changes nothing and does not say it did", async () => {
  const id = await live(), was = await row(id);
  await revoke(id);
  assert.equal(await push(id), null);
  await unchanged(id, was);
});

test("the button to push is there when something can be pushed, also after translating again", async () => {
  const id = await draft();
  await translate(id);
  const button = async () => has((await windows(id)).languages, PUSH);
  assert.ok(!(await button()), "no link");
  await publish(id);
  assert.ok(!(await button()), "just published");
  await translate(id);
  assert.ok(await button(), "translated again");
  await push(id);
  assert.ok(!(await button()), "pushed");
  await translate(id, "fr");
  assert.ok(await button(), "a new language");
  await push(id);
  await put(id, NEW);
  await translate(id);
  await translate(id, "es");
  assert.ok(!(await button()), "translated from a draft that is not live");
  await revoke(id);
  assert.ok(!(await button()), "withdrawn");
});

test("after a push the window names the languages that were left out", async () => {
  const id = await live(["de", "fr"]);
  assert.ok((await windows(id, { done: "published" })).languages.includes("已把所有语言版本同步到线上链接。"));
  await put(id, NEW);
  await translate(id, "de");
  await translate(id, "fr");
  await put(id, TEXT);
  await translate(id, "es");
  assert.equal(await push(id), "published");
  const zh = (await windows(id, { done: "published" })).languages;
  assert.ok(zh.includes("对得上的语言版本已同步到线上链接。Deutsch、Français 的译文和线上的原文对不上，没有同步，线上没有变。"), zh);
  assert.ok(!zh.includes("所有语言版本"));
  const en = (await windows(id, { done: "published", lang: "en" })).languages;
  assert.ok(en.includes("The matching language versions are now on the live link. Not updated, because they don't match the live original: Deutsch, Français. Nothing changed for them."), en);
});

test("a publish in the middle of a push: the languages end up with the numbers of the version that is live", async () => {
  const id = await live();
  const { publishReportAs } = await import("./slides/publishing");
  const client = (db as unknown as { $client: { query: (...args: unknown[]) => Promise<unknown> } }).$client, { query } = client;
  let price = 2;
  for (let nth = 1; nth <= 14; nth++) {
    await priceIs(id, ++price);
    const deck = await read(id);
    let asked = 0, publishing: Promise<unknown> | undefined;
    client.query = function (...args) {
      if (++asked === nth) publishing = publishReportAs(who().user.id, who().org, deck);
      return query.apply(this, args);
    };
    await push(id);
    client.query = query;
    await (publishing ?? publishReportAs(who().user.id, who().org, deck));
    assert.equal(await says(id, "de"), `报价甲 ${price}`, `publishing began at query ${nth}`);
  }
});

test("the publish window says which languages stay as they are and which will not go live", async () => {
  const id = await live(["de", "fr"]);
  const words = async (lang?: string) => (await windows(id, { lang })).publish;
  assert.ok(!(await words()).includes("译文"));
  await put(id, NEW);
  await translate(id, "es");
  await put(id, `${NEW}\n末尾\n`);
  const zh = await words();
  assert.ok(zh.includes("Deutsch、Français 的译文还是旧的，客户会继续看到上次发布的那一页，文字和数字都不会变，里面可能有你后来删掉的内容。可以先到「多语言」重新翻译。"), zh);
  assert.ok(zh.includes("Español 的译文是旧的，这次不会上线。请先到「多语言」重新翻译。"), zh);
  const en = await words("en");
  assert.ok(en.includes("Out-of-date translations: Deutsch, Français. Buyers will keep seeing the page as it was last published, with the old text and numbers. It may include content you have deleted since. You can translate them again under Languages first."), en);
  assert.ok(en.includes("Out-of-date translations: Español. They will not go live this time. Translate them again under Languages first."), en);
  await revoke(id);
  const withdrawn = await words();
  assert.ok(withdrawn.includes("Deutsch、Español、Français 的译文是旧的，这次不会上线。") && !withdrawn.includes("还是旧的"), withdrawn);
});

test("the connector tells which languages kept their old page and which are not live", async () => {
  const id = await live();
  const none = await call("publish_page", { id }) as Record<string, unknown>;
  assert.deepEqual(Object.keys(none), ["id", "public_url", "version", "revision"]);
  const was = await row(id);
  await translate(id, "fr");
  await put(id, NEW);
  const told = await call("publish_page", { id }) as { languages: unknown; note: string };
  assert.deepEqual(told.languages, { still_old_page: ["de"], not_live: ["fr"] });
  assert.equal(told.note, "Out-of-date translations: Deutsch. Buyers will keep seeing the page as it was last published, with the old text and numbers. It may include content you have deleted since. You can translate them again under Languages first. Out-of-date translations: Français. They will not go live this time. Translate them again under Languages first.");
  await unchanged(id, was);
  model.sent.length = 0;
});
