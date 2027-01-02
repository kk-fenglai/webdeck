import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { decodeEntities, type DeckChart, type DeckData, type DeckValue } from "@webdeck/deck";
import { db, withTransaction } from "./db";
import { deckMessages, decks, deckSources, deckTranslations, deckVersions, departments, knowledgeFiles, members, orgs, publicationLangs, publications, users } from "./db/schema";
import { SOURCE_KEPT } from "./slides/translations";
import { createPageVersion, loadPublication, publishDeck, renderDeckHtml, replaceDraft, snapshotLanguages, type PublishSettings } from "./publish";
import { provisionalTitle } from "./first-turn";
import { markAutoNamed } from "./project-name";
import { slidesPage } from "./reader-page";
import { publishReportAs } from "./slides/publishing";
import { replaceDeckData } from "./slides/store";

before(migrated);

const SECRETS = [
  "成本表", "底价目录", "K-200 内部卡片", "附件工作表", "卡片工作表", "B2", "B9", "编辑小王", "负责人林伟", "销售一部", "1399", "777.77", "没用到的图", "没用到的数字", "2026-W51",
  "内部批注", "cost_price", "nowhere", "gone", "data-key=",
];
const MARKDOWN = [
  "<!-- .class: cover -->\n<!-- 内部批注：底价 {{v:price}} -->\n# 封边机报价方案\n\n含税<!-- 内部批注\n{{v:cost_price}} -->价",
  "## 价格 {{v:price}} {{src: 作者手写的引用}}\n\n{{chart:price}}\n\n{{chart:untitled}}\n\n{{chart:missing}}\n\n成本 {{v:cost_price}}，运费 {{v:nowhere}}\n\n{{chart:nowhere}}\n\n???\n备注里提到 id=\"webdeck-data\" 和 $& $1<!-- 内部批注 -->\n\n{{chart:price}}",
  "## 代码\n\n```\n<script type=\"application/json\" id=\"webdeck-data\">{}</script>\n<figcaption><span class=\"wd-src\" title=\"x\">x</span></figcaption>\n    if (!calm()) each(s.querySelectorAll(\".wd-v\"), count);\n<!-- 代码里的注释 -->\n<!-- .class: center -->\n```\n\n行内 `<!-- 也是正文 -->`\n\n<script type=\"application/json\" id=\"webdeck-data\">{\"mine\":1}</script>",
].join("\n\n---\n\n");
const ENGLISH = MARKDOWN.replace("# 封边机报价方案", "# The offer for our edge banding machine").replace("## 价格", "## The price for you").replace("备注里提到", "The note says");

const value = (key: string, n: number, extra: Partial<DeckValue> = {}): DeckValue => ({ key, label: key, value: n, unit: "USD", source: null, edited: null, ...extra });
const chart = (key: string, title: string | undefined, valueKeys: string[]): DeckChart => ({ key, type: "bar", title, categories: valueKeys.map((_, i) => `型号${i + 1}`), series: [{ name: "价格", valueKeys }] });

/** A deck whose numbers come from a file, a product card and an edit by hand, with an English translation, never published. */
async function draft() {
  const [owner] = await db.insert(users).values({ email: `${crypto.randomUUID()}@example.com`, name: "负责人林伟" }).returning();
  const [editor] = await db.insert(users).values({ email: `${crypto.randomUUID()}@example.com`, name: "编辑小王" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: crypto.randomUUID() }).returning();
  await db.insert(members).values({ orgId: org.id, userId: owner.id, role: "admin" });
  const [department] = await db.insert(departments).values({ orgId: org.id, name: "销售一部" }).returning();
  const [file] = await db.insert(knowledgeFiles).values({ orgId: org.id, name: "成本表 $1.xlsx", kind: "xlsx", uploadedBy: owner.id }).returning();
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: owner.id, departmentId: department.id, period: "2026-W51", kind: "slides", title: "给客户的报价", lang: "zh-CN", theme: "vault", markdown: MARKDOWN }).returning();
  await db.insert(deckSources).values({ deckId: deck.id, fileId: file.id });
  await db.insert(deckTranslations).values({ deckId: deck.id, sourceMarkdown: deck.markdown, sourceVersionId: SOURCE_KEPT, lang: "en", markdown: ENGLISH });
  const cell = (at: string) => ({ kind: "cell" as const, fileId: file.id, sheet: "附件工作表", cell: at });
  const data: DeckData = {
    values: {
      price: value("price", 1180, { source: cell("B2"), edited: { by: editor.id, at: "2026-12-20T01:00:00Z", original: 1399 } }),
      card: value("card", 1050, { source: { kind: "card", cardId: "card-id", field: "priceRange", card: "K-200 内部卡片", file: "底价目录.pdf", page: 3, sheet: "卡片工作表" } }),
      cost_price: value("cost_price", 0, { value: "", label: "成本价 <含税>", source: { kind: "derived", op: "ratio", of: ["price", "gone"] } }),
      unused: value("unused", 777.77, { label: "没用到的数字", source: cell("B9") }),
    },
    charts: { price: chart("price", "价格对比 $&", ["price", "card"]), untitled: chart("untitled", undefined, ["price"]), missing: chart("missing", undefined, ["card", "gone", "nowhere", "cost_price"]), unused: chart("unused", "没用到的图", ["unused"]) },
  };
  await replaceDeckData(deck.id, data, db);
  const fresh = async () => (await db.select().from(decks).where(eq(decks.id, deck.id)))[0];
  return {
    deck, org, owner, data, fresh,
    publish: async (settings?: PublishSettings) => publishDeck(await fresh(), org, owner.id, settings),
    /** What the public link answers with in each language, and to someone who names none. */
    served: async () => {
      const [pub] = await db.select().from(publications).where(eq(publications.deckId, deck.id));
      const row = (await loadPublication(pub.slug))!;
      const get = async (param: string | null) => slidesPage(row, { want: { param, cookie: undefined, header: null }, email: null, visit: null });
      return { zh: await get("zh-CN"), en: await get("en"), plain: await get(null) };
    },
  };
}

/** The slides' own document, which the page around it carries escaped. */
const slidesIn = (page: string) => decodeEntities(page.match(/ srcdoc="([^"]*)"/)![1]);

function assertPublic(page: string) {
  const html = slidesIn(page);
  for (const s of SECRETS) assert.ok(!page.includes(s) && !html.includes(s), `the source has ${s}`);
  assert.doesNotMatch(html.slice(0, html.indexOf("</head>")), /webdeck-data"|publishedAt/);
  assert.match(html, /<span class="wd-src" title="作者手写的引用">作者手写的引用<\/span>/);
  assert.match(html, /id=&quot;webdeck-data&quot; .{1,3} \$&amp; \$1/);
  assert.match(html, /&lt;span class=&quot;wd-src&quot; title=&quot;x&quot;&gt;x&lt;\/span&gt;/);
  assert.ok(html.includes('<script type="application/json" id="webdeck-data">{"mine":1}</script>'));
  assert.ok(html.includes("if (!calm()) each(s.querySelectorAll(&quot;.wd-v&quot;), count);"));
  assert.ok(!html.includes(COUNT_UP), "the numbers count up");
  const captions = [...html.matchAll(/<figcaption>(.*?)<\/figcaption>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
  const english = html.includes('<html lang="en"');
  // the name is Chinese, so an English page says only that something is missing
  const [nameless, named] = english ? ["Missing data", "Missing data"] : ["缺少数据", "缺少数据：成本价 &lt;含税&gt;"];
  assert.deepEqual(captions, ["价格对比 $&amp;", english ? nameless : `${nameless} ${named}`, "价格对比 $&amp;"]);
  const text = html.replace(/<[^>]+>/g, "");
  assert.ok(text.includes(`成本 ${named}，运费 ${nameless}\n`), "missing values in the text");
  const slides = html.slice(html.indexOf("<main"), html.lastIndexOf("</main>"));
  assert.ok(!slides.includes("<!--"));
  assert.ok(text.includes("含税价"));
  assert.match(slides, /<section class="slide cover" data-index="1">/);
  assert.match(slides, /<section class="slide" data-index="3">/);
  for (const code of ["代码里的注释", ".class: center", "也是正文"]) assert.ok(slides.includes(`&lt;!-- ${code} --&gt;`), code);
  assert.equal((html.match(/<figure class="wd-chart"/g) ?? []).length, 4);
}

test("a published page and its translation carry nothing internal, in the page or its source", async () => {
  const d = await draft();
  await d.publish();
  const { zh, en, plain } = await d.served();
  assert.deepEqual([zh.lang, en.lang, plain.lang], ["zh-CN", "en", "zh-CN"]);
  assert.match(en.html, /The offer for our edge banding machine/);
  for (const page of [zh, en, plain]) { assertPublic(page.html); assert.match(slidesIn(page.html), /id="wd-privacy"[\s\S]*id="wd-lang"/); assert.ok(page.html.includes("data-webdeck-tracker") && !slidesIn(page.html).includes("data-webdeck-tracker"), "the visit is recorded by the page around the slides"); }
  const stored = [...await db.select({ html: deckVersions.html }).from(deckVersions).where(eq(deckVersions.deckId, d.deck.id)), ...await db.select({ html: publicationLangs.html }).from(publicationLangs)];
  for (const { html } of stored) for (const s of SECRETS) assert.ok(!html.includes(s), `stored with ${s}`);
});

// The data block and chart captions as earlier versions of the builder wrote them (b2d458f, 05c508d, 2bbc28b and 4d1807d).
const META = `"title":"给客户的报价","department":"销售一部","period":"2026-W51","author":"负责人林伟","version":1,"publishedAt":"2026-12-22T06:19:46.123Z"`;
const EDITED = (by: string) => `"edited":{${by}"at":"2026-12-20T01:00:00Z","original":1399}`;
const UNUSED = `"charts":{"unused":{"key":"unused","type":"bar","title":"没用到的图 \\u003c/script>","categories":[],"series":[]}}`;
// How the runtime of those versions (db18708 to 6344f8a) set the numbers counting when a section came in.
const COUNT_UP = '    if (!calm()) each(s.querySelectorAll(".wd-v"), count);\n';
const chip = (name: string, short = name) => `<span class="wd-src" title="${name}">${short}</span>`;
const LEGACY = {
  "file ids": {
    data: `{${META},"values":{"price":{"key":"price","value":1180,"source":{"kind":"cell","fileId":"f-1","sheet":"附件工作表","cell":"B2"},${EDITED('"by":"u-1",')}},"unused":{"label":"没用到的数字","value":777.77}},${UNUSED}}`,
    chips: [chip("f-1"), chip("f-2")],
  },
  "names, and cards with ids": {
    data: `{${META},"values":{"price":{"key":"price","value":1180,"source":{"kind":"cell","sheet":"附件工作表","cell":"B2","file":"成本表 $1.xlsx"},${EDITED('"by":"编辑小王",')}},"card":{"source":{"kind":"card","cardId":"card-id","card":"K-200 内部卡片","sheet":"卡片工作表"}}},${UNUSED}}`,
    chips: [chip("成本表 &quot;$1&quot; &amp; 很长的名字.xlsx", "成本表 &quot;$1&quot; &amp;…"), chip("K-200 内部卡片")],
  },
  "names only": {
    data: `{${META},"values":{"price":{"key":"price","value":1180,"source":{"kind":"cell","sheet":"附件工作表","cell":"B2","file":"成本表 $1.xlsx"},${EDITED("")}}},${UNUSED}}`,
    chips: [chip("底价目录.pdf"), chip("文件已删除")],
  },
};

/** A page as it was stored then: the data block in <head>, the source names after each chart's title, numbers that count up, the comments of the Markdown, and keys in place of names. */
const asStored = (studioHtml: string, { data, chips }: (typeof LEGACY)[keyof typeof LEGACY]) => {
  const names = chips.join(" ");
  return studioHtml
    .replace("<style>\n", (style) => `<script type="application/json" id="webdeck-data">${data}</script>\n${style}`)
    .replace(/(缺少数据：|Missing data: )成本价 &lt;含税&gt;/g, "$1cost_price")
    .replace("    swipeHints(s);\n", (line) => line + COUNT_UP)
    .replace(/(<figure class="wd-chart"[^>]*>)([\s\S]*?)(?:<figcaption>(.*?)<\/figcaption>)?<\/figure>/g, (_, open: string, drawing: string, caption = "") => {
      const [title, todo] = caption.startsWith("<span") ? ["", caption] : [caption, ""];
      return `${open}${drawing}<figcaption>${[title, names, todo].filter(Boolean).join(" ")}</figcaption></figure>`;
    });
};

async function storeAs({ deck, org }: Pick<Awaited<ReturnType<typeof draft>>, "deck" | "org">, form: (typeof LEGACY)[keyof typeof LEGACY]) {
  const deckId = deck.id;
  const page = (lang: string, markdown: string, data: DeckData | null, slug?: string) => asStored(renderDeckHtml({ ...deck, lang }, org, markdown, { for: "studio", fileNames: {}, data: data ?? undefined }, slug).html.replace(/ ?<span class="wd-src" title="(文件已删除|File deleted|底价目录\.pdf|K-200 内部卡片)">[^<]*<\/span>/g, "").replace("<figcaption> ", "<figcaption>").replace("<figcaption></figcaption>", ""), form);
  const [pub] = await db.select().from(publications).where(eq(publications.deckId, deckId));
  for (const v of await db.select().from(deckVersions).where(eq(deckVersions.deckId, deckId))) await db.update(deckVersions).set({ html: page(deck.lang, v.markdown, v.data) }).where(eq(deckVersions.id, v.id));
  const pubData = (await loadPublication(pub.slug))!.data;
  for (const l of await db.select().from(publicationLangs).where(eq(publicationLangs.publicationId, pub.id))) await db.update(publicationLangs).set({ html: page(l.lang, ENGLISH, pubData, pub.slug) }).where(eq(publicationLangs.id, l.id));
  return (await loadPublication(pub.slug))!.html;
}

for (const [name, form] of Object.entries(LEGACY)) {
  test(`a link published earlier (${name}) is served exactly as one published today, with nothing changed in the database`, async () => {
    const d = await draft();
    await d.publish();
    const today = await d.served();
    const old = await storeAs(d, form);
    for (const s of ["1399", "没用到的图", form.chips[0], COUNT_UP, "<!-- 内部批注", '<span class="wd-todo">缺少数据：cost_price</span>', 'class="wd-v" data-key="price"']) assert.ok(old.includes(s), `the earlier form had ${s}`);
    const now = await d.served();
    for (const lang of ["zh", "en", "plain"] as const) { assertPublic(now[lang].html); assert.equal(now[lang].html, today[lang].html); }
    assert.equal((await loadPublication((await db.select().from(publications).where(eq(publications.deckId, d.deck.id)))[0].slug))!.html, old);
  });
}

test("publishing again without a change keeps the version, also after a change to the link's settings and for a page stored in the earlier form", async () => {
  const d = await draft();
  assert.equal((await d.publish()).version, 1);
  assert.equal((await d.publish()).version, 1);
  assert.equal((await d.publish({ requireEmail: true })).version, 1);
  await storeAs(d, LEGACY["names only"]);
  assert.equal((await d.publish()).version, 1);
  assertPublic((await d.served()).en.html);
});

test("the owner, the department and the period are not on the page, so changing them makes no new version", async () => {
  const d = await draft();
  await d.publish();
  await db.update(decks).set({ period: "2026-W52", departmentId: null }).where(eq(decks.id, d.deck.id));
  await db.update(users).set({ name: "王芳" }).where(eq(users.id, d.owner.id));
  assert.equal((await d.publish()).version, 1);
});

test("a change to what readers see makes a new version", async () => {
  const d = await draft();
  let version = (await d.publish()).version;
  const next = async (what: string) => assert.equal((await d.publish()).version, ++version, what);
  for (const patch of [{ title: "新报价" }, { theme: "signal" }, { customerName: "Müller" }, { markdown: MARKDOWN.replace("价格", "新价格") }]) {
    await db.update(decks).set(patch).where(eq(decks.id, d.deck.id));
    await next(JSON.stringify(patch).slice(0, 40));
  }
  d.data.values.price.value = 1190;
  await replaceDeckData(d.deck.id, d.data, db);
  await next("a number");
  d.data.charts.price.title = "新标题";
  await replaceDeckData(d.deck.id, d.data, db);
  await next("a chart's title");
  Object.assign(d.org, { brand: { companyName: "Kaiyue GmbH" } });
  await next("the company");
});

test("a link keeps the charts as they were drawn when it was published, and publishing again without a change draws them anew", async () => {
  const d = await draft();
  const pub = await d.publish();
  const charts = async () => (slidesIn((await d.served()).zh.html).match(/<svg[^]*?<\/svg>/g) ?? []).join("");
  const now = await charts();
  // the axis numbers where the builder used to put them, whatever their length
  const stored = (await db.select().from(deckVersions).where(eq(deckVersions.id, pub.versionId)))[0].html;
  await db.update(deckVersions).set({ html: stored.replaceAll('<text x="42"', '<text x="41"') }).where(eq(deckVersions.id, pub.versionId));
  assert.notEqual(await charts(), now);
  assert.equal((await d.publish()).version, pub.version + 1);
  assert.equal(await charts(), now);
});

test("a link whose charts were drawn with narrow margins shows their text past the drawing, in every language, with nothing changed in the database", async () => {
  const d = await draft();
  await db.update(decks).set({ title: "报价 </head><body>" }).where(eq(decks.id, d.deck.id));
  d.data.values.price.value = 199499;
  await replaceDeckData(d.deck.id, d.data, db);
  const pub = await d.publish();
  const shows = (html: string) => [...html.matchAll(/<style>\.wd-chart svg\{[^}]*overflow:visible/g)].map((m) => m.index!);
  const today = await d.served();
  for (const lang of ["zh", "en", "plain"] as const) {
    assert.match(slidesIn(today[lang].html), /<svg direction="ltr" viewBox=/);
    assert.deepEqual(shows(slidesIn(today[lang].html)), [], "charts drawn now need nothing");
  }
  const before = (html: string) => html.replaceAll('<svg direction="ltr" viewBox=', "<svg viewBox=").replace(/<text x="[\d.]+"( y="[\d.]+" font-size="11" text-anchor="end")/g, '<text x="42"$1');
  const [version] = await db.select().from(deckVersions).where(eq(deckVersions.id, pub.versionId));
  const [english] = await db.select().from(publicationLangs).where(eq(publicationLangs.publicationId, pub.id));
  await db.update(deckVersions).set({ html: before(version.html) }).where(eq(deckVersions.id, version.id));
  await db.update(publicationLangs).set({ html: before(english.html) }).where(eq(publicationLangs.id, english.id));
  const old = await d.served();
  for (const lang of ["zh", "en", "plain"] as const) {
    const slides = slidesIn(old[lang].html);
    const at = shows(slides);
    assert.equal(at.length, 1, lang);
    assert.ok(at[0] < slides.indexOf("</head>"), "in the head");
    assert.match(slides, /<svg style="--wd-room:12px" viewBox=/, "room for the number where the chart scrolls");
  }
  assert.equal((await db.select().from(deckVersions).where(eq(deckVersions.id, version.id)))[0].html, before(version.html));
});

test("a version saved while editing names each chart's sources and was never published, so the first publish makes its own", async () => {
  const d = await draft();
  const { version: saved } = await withTransaction((tx) => replaceDraft(d.deck, d.org, d.owner.id, "kept:before-ai", { markdown: MARKDOWN, data: d.data, note: "AI" }, tx));
  assert.match(saved.html, /class="wd-src" title="成本表 \$1\.xlsx"/);
  assert.match(saved.html, /class="wd-src" title="底价目录\.pdf"/);
  assert.equal((await d.publish()).version, saved.version + 1);
});

test("a change to the title or the customer shows in no language of the link before it is published, also when its languages are updated", async () => {
  const d = await draft();
  const title = 'Q&A "报价" <2026> $& &amp;lt;';
  await db.update(decks).set({ title, customerName: "Müller & Söhne" }).where(eq(decks.id, d.deck.id));
  const pub = await d.publish();
  const before = await d.served();
  await db.update(decks).set({ title: "内部代号", customerName: "秘密客户" }).where(eq(decks.id, d.deck.id));
  await snapshotLanguages(await d.fresh(), d.org, pub.id, pub.version);
  const after = await d.served();
  for (const lang of ["zh", "en"] as const) {
    assert.equal(after[lang].html, before[lang].html);
    assert.match(after[lang].html, /<title>Q&amp;A &quot;报价&quot; &lt;2026&gt; \$&amp; &amp;amp;lt;<\/title>/);
  }
  assert.match(after.en.html, /<meta property="og:description" content="Kaiyue · Slides for Müller &amp; Söhne">/);
  assert.equal((await loadPublication(pub.slug))!.title, title);
  await d.publish();
  assert.equal((await loadPublication(pub.slug))!.title, "内部代号");
  assert.match((await d.served()).en.html, /<title>内部代号<\/title>[\s\S]*Slides for 秘密客户/);
});

/** A free page called `title` with one version, whose own <title> is `own`. `auto`: nobody chose its name. */
async function freePage(title: string, own: string, { auto = false } = {}) {
  const [owner] = await db.insert(users).values({ email: `${crypto.randomUUID()}@example.com` }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: crypto.randomUUID() }).returning();
  await db.insert(members).values({ orgId: org.id, userId: owner.id, role: "admin" });
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: owner.id, kind: "page", title, lang: "en" }).returning();
  if (auto) await withTransaction((tx) => markAutoNamed(tx, deck));
  const fresh = async () => (await db.select().from(decks).where(eq(decks.id, deck.id)))[0];
  const save = async (n: number, own_ = own) => createPageVersion(await fresh(), `<!doctype html><html lang="en"><head><title>${own_}</title></head><body>${n}</body></html>`, owner.id, "note", (await fresh()).currentVersionId);
  await save(1);
  const publish = async () => publishDeck(await fresh(), org, owner.id);
  const rename = (to: string) => db.update(decks).set({ title: to }).where(eq(decks.id, deck.id));
  const shown = async () => (await loadPublication((await db.select().from(publications).where(eq(publications.deckId, deck.id)))[0].slug))!.title;
  /** As versions published before the title was recorded with them. */
  const forget = () => db.update(deckVersions).set({ slideTitles: [title] }).where(eq(deckVersions.deckId, deck.id));
  const say = (content: string) => db.insert(deckMessages).values({ deckId: deck.id, userId: owner.id, role: "user", content });
  const name = async () => (await fresh()).title;
  /** As the publish dialog's form does. */
  const submit = async (settings?: PublishSettings) => (await publishReportAs(owner.id, org, await fresh(), settings)).outcome;
  return { save, publish, rename, shown, forget, say, name, submit };
}

test("a free page goes by the title it was published under, until it is published again", async () => {
  const p = await freePage("Brief for the boss", "Spring fair");
  await p.rename('Fair & "friends" <1>');
  assert.equal((await p.publish()).version, 1);
  assert.equal(await p.shown(), 'Fair & "friends" <1>');
  await p.rename("Secret name");
  await p.save(2);
  assert.equal(await p.shown(), 'Fair & "friends" <1>');
  assert.equal((await p.publish()).version, 2);
  assert.equal(await p.shown(), "Secret name");
});

test("a free page published before its title was recorded keeps it, and once renamed goes by its own <title>", async () => {
  const p = await freePage("Spring", "Spring fair &amp; more");
  await p.publish();
  await p.forget();
  assert.equal(await p.shown(), "Spring");
  await p.rename("Secret name");
  assert.equal(await p.shown(), "Spring fair & more");
  const untitled = await freePage("Brief for the boss", "[[To confirm: name]]");
  await untitled.publish();
  await untitled.forget();
  await untitled.rename("Secret name");
  assert.equal(await untitled.shown(), "Kaiyue");
});

test("a free page's name follows its <title> while nobody chose it, and a name the author chose stays", async () => {
  const p = await freePage("Spring fair", "Spring fair", { auto: true });
  await p.publish();
  await p.save(2, "Q&amp;A &lt;live&gt;");
  assert.equal(await p.name(), "Q&A <live>");
  assert.equal(await p.shown(), "Spring fair", "readers keep the published title until it is published again");
  await p.publish();
  assert.equal(await p.shown(), "Q&A <live>");
  await p.save(3, "[[To confirm: name]]");
  assert.equal(await p.name(), "Q&A <live>", "a placeholder names nothing");
  await p.save(4, "Later");
  assert.equal(await p.name(), "Later");
  await p.rename("My own name");
  await p.save(5, "Another");
  assert.equal(await p.name(), "My own name");
});

test("going back to an earlier version takes its <title> back", async () => {
  const p = await freePage("First", "First", { auto: true });
  await p.save(2, "Second");
  assert.equal(await p.name(), "Second");
  await p.save(1, "First");
  assert.equal(await p.name(), "First");
});

test("a page still named after its first sentence is named by the first version that has a title", async () => {
  const sentence = "Make a page for the spring fair, with a short survey at the end";
  const p = await freePage(provisionalTitle(sentence), "[[To confirm: name]]", { auto: true });
  await p.say(sentence);
  await p.save(2, "Spring fair");
  assert.equal(await p.name(), "Spring fair");
});

test("a page whose request names its title keeps that title, whatever its <title> says", async () => {
  const sentence = "Make a page for the spring fair. Title: Fair Offers. Three products";
  const p = await freePage(provisionalTitle(sentence), "[[To confirm: name]]", { auto: true });
  await p.say(sentence);
  await p.save(2, "Welcome to the spring fair");
  assert.equal(await p.name(), "Fair Offers");
});

test("a <title> over the name's length is cut the same way each time, so the name goes on following it", async () => {
  const long = `${"a".repeat(119)}\u{1F389} fair`;
  const p = await freePage("Start", "Start", { auto: true });
  await p.save(2, long);
  assert.equal(await p.name(), "a".repeat(119));
  await p.save(3, `${"b".repeat(119)} c&#0;d`);
  assert.equal(await p.name(), "b".repeat(119));
  await p.save(4, "Short&#0;er");
  assert.equal(await p.name(), "Short er");
});

test("publishing a free page says whether readers got a new version, a new title, or nothing new", async () => {
  const p = await freePage("Spring", "Spring");
  assert.equal(await p.submit(), "new");
  assert.equal(await p.submit(), "same");
  assert.equal(await p.submit({ password: "p", expiresAt: new Date(Date.now() + 86_400_000), requireEmail: true }), "same");
  await p.rename("Autumn");
  assert.equal(await p.submit({ clearPassword: true }), "updated");
  assert.equal(await p.submit(), "same");
  await p.save(2);
  assert.equal(await p.submit(), "new");
  await p.forget();
  assert.equal(await p.submit(), "updated", "published before titles were recorded: readers saw its <title>");
});

test("publishing slides says the same: a new title is a new version, a new translation is an update", async () => {
  const d = await draft();
  const submit = async (settings?: PublishSettings) => (await publishReportAs(d.owner.id, d.org, await d.fresh(), settings)).outcome;
  assert.equal(await submit(), "new");
  assert.equal(await submit({ password: "p" }), "same");
  await db.update(deckTranslations).set({ markdown: ENGLISH.replace("The offer", "Our offer") }).where(eq(deckTranslations.deckId, d.deck.id));
  assert.equal(await submit(), "updated");
  assert.equal(await submit(), "same");
  await db.update(decks).set({ title: "新标题" }).where(eq(decks.id, d.deck.id));
  assert.equal(await submit(), "new");
});
