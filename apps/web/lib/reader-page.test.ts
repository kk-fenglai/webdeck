import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { decodeEntities } from "@webdeck/deck";
import { db } from "./db";
import { decks, deckTranslations, deckVersions, orgs, publicationLangs, users } from "./db/schema";
import { SOURCE_KEPT } from "./slides/translations";
import { loadPublication, publishDeck, snapshotLanguages } from "./publish";
import { slidesPage } from "./reader-page";

before(migrated);

const ENGLISH = "# Vacuum bottles for your stores\n\nWe ship to Germany in 45 days, and the price is for the full order.";
const CHINESE = "# Trail500 报价\n\n| Item | Value |\n|---|---|\n| Material | Stainless steel for the body |\n| Lid | PP with a silicone ring for the seal |\n\n以上价格含税，有效期三十天。";
const GERMAN = "# Isolierflaschen für Ihre Filialen\n\nWir liefern in 45 Tagen nach Deutschland.";
const ARABIC = "# قوارير معزولة لمتاجركم\n\nنشحن الطلب إلى ألمانيا خلال خمسة وأربعين يوما.";

/** A published page whose <html> says it is in `named`, with these translations stored beside it, as earlier versions left them. */
async function published(markdown: string, named: string, translations: Record<string, string> = {}) {
  const [owner] = await db.insert(users).values({ email: `${crypto.randomUUID()}@example.com`, name: "Lin" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: crypto.randomUUID() }).returning();
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: owner.id, kind: "slides", title: "Trail500", lang: named, theme: "vault", markdown }).returning();
  for (const [lang, md] of Object.entries(translations)) await db.insert(deckTranslations).values({ deckId: deck.id, sourceMarkdown: deck.markdown, sourceVersionId: SOURCE_KEPT, lang, markdown: md });
  const pub = await publishDeck(deck, org, owner.id);
  const [v] = await db.select().from(deckVersions).where(eq(deckVersions.id, pub.versionId));
  const html = v.html.replace(/<html lang="[^"]*"(?: dir="rtl")?/, `<html lang="${named}"${named === "ar" ? ' dir="rtl"' : ""}`);
  await db.update(deckVersions).set({ html }).where(eq(deckVersions.id, v.id));
  const get = async (want: { param?: string; cookie?: string; header?: string } = {}) => {
    const page = await slidesPage((await loadPublication(pub.slug))!, { want: { param: want.param ?? null, cookie: want.cookie, header: want.header ?? null }, email: null, visit: null });
    const slides = decodeEntities(page.html.match(/ srcdoc="([^"]*)"/)![1]);
    return {
      lang: page.lang, available: page.available, tag: slides.match(/<html[^>]*?(?= data-theme)/)?.[0],
      note: slides.match(/id="wd-privacy" role="note" lang="([^"]+)"/)?.[1], update: page.html.match(/"updated":"([^"]+)"/)?.[1],
      title: slides.match(/<h1>(.*?)<\/h1>/)?.[1], switcher: slides.includes('id="wd-lang"'),
    };
  };
  return { deck, org, pub, get };
}
const EN = { lang: "en", available: ["en"], tag: '<html lang="en"', note: "en", update: "These slides were updated", title: "Vacuum bottles for your stores", switcher: false };

test("an English page stored as Chinese is served as English, whatever the reader's browser asks for", async () => {
  const { get } = await published(ENGLISH, "zh-CN");
  for (const header of [undefined, "en", "de-DE,de;q=0.9", "zh-CN,zh;q=0.9"]) assert.deepEqual(await get({ header }), EN);
});

test("a Chinese page stays Chinese, also with English models and a specification table", async () => {
  const { get } = await published(CHINESE, "zh-CN");
  for (const header of [undefined, "en", "zh-CN"]) {
    const page = await get({ header });
    assert.deepEqual([page.lang, page.tag, page.note, page.update], ["zh-CN", '<html lang="zh-CN"', "zh-CN", "幻灯片已更新"]);
  }
});

test("each translation keeps its own language", async () => {
  const { get } = await published(CHINESE, "zh-CN", { en: ENGLISH, ar: ARABIC });
  assert.deepEqual(await get({ param: "en" }), { ...EN, available: ["zh-CN", "en", "ar"], switcher: true });
  const arabic = await get({ header: "ar" });
  assert.deepEqual([arabic.lang, arabic.tag, arabic.note], ["ar", '<html lang="ar" dir="rtl"', "en"]);
  assert.equal((await get()).note, "zh-CN");
});

test("an English page stored as Chinese is offered once beside its translations, and an earlier choice of it still counts", async () => {
  const { get, pub } = await published(ENGLISH, "zh-CN", { de: GERMAN });
  // the English translation an earlier version stored beside the English page
  await db.insert(publicationLangs).values({ publicationId: pub.id, lang: "en", version: 1, html: '<html lang="en" data-theme="vault"><h1>Translated</h1></body>' });
  const own = { ...EN, available: ["en", "de"], switcher: true };
  assert.deepEqual(await get(), own);
  assert.deepEqual(await get({ header: "en" }), own);
  assert.deepEqual(await get({ param: "zh-CN", header: "de" }), own);
  assert.deepEqual(await get({ cookie: "zh-CN", header: "de" }), own);
  assert.equal((await get({ header: "de" })).title, "Isolierflaschen für Ihre Filialen");
});

test("updating the languages of such a link stores the Chinese translation, and not a second English page", async () => {
  const { get, deck, org, pub } = await published(ENGLISH, "zh-CN", { "zh-CN": CHINESE, en: ENGLISH });
  await snapshotLanguages(deck, org, pub.id, pub.version);
  assert.deepEqual((await get()).available, ["en", "zh-CN"]);
  assert.equal((await get({ param: "zh-CN" })).title, "Trail500 报价");
});

test("the reading direction follows the language", async () => {
  assert.equal((await (await published(ARABIC, "zh-CN")).get()).tag, '<html lang="ar" dir="rtl"');
  assert.equal((await (await published(ENGLISH, "ar")).get()).tag, '<html lang="en"');
});
