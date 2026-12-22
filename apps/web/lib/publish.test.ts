import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import type { DeckChart, DeckData, DeckValue } from "@webdeck/deck";
import { db } from "./db";
import { decks, deckSources, deckTranslations, deckVersions, departments, knowledgeFiles, orgs, publicationLangs, publications, users } from "./db/schema";
import { createVersion, loadPublication, publishDeck, type PublishSettings } from "./publish";
import { slidesPage } from "./reader-page";
import { replaceDeckData } from "./slides/store";

before(migrated);

const SECRETS = [
  "成本表", "底价目录", "K-200 内部卡片", "附件工作表", "卡片工作表", "B2", "B9", "编辑小王", "负责人林伟", "销售一部", "1399", "777.77", "没用到的图", "没用到的数字", "2026-W51",
];
const MARKDOWN = [
  "# 封边机报价方案",
  "## 价格 {{v:price}} {{src: 作者手写的引用}}\n\n{{chart:price}}\n\n{{chart:untitled}}\n\n{{chart:missing}}\n\n???\n备注里提到 id=\"webdeck-data\" 和 $& $1\n\n{{chart:price}}",
  "## 代码\n\n```\n<script type=\"application/json\" id=\"webdeck-data\">{}</script>\n<figcaption><span class=\"wd-src\" title=\"x\">x</span></figcaption>\n    if (!calm()) each(s.querySelectorAll(\".wd-v\"), count);\n```\n\n<script type=\"application/json\" id=\"webdeck-data\">{\"mine\":1}</script>",
].join("\n\n---\n\n");
const ENGLISH = MARKDOWN.replace("# 封边机报价方案", "# The offer for our edge banding machine").replace("## 价格", "## The price for you").replace("备注里提到", "The note says");

const value = (key: string, n: number, extra: Partial<DeckValue> = {}): DeckValue => ({ key, label: key, value: n, unit: "USD", source: null, edited: null, ...extra });
const chart = (key: string, title: string | undefined, valueKeys: string[]): DeckChart => ({ key, type: "bar", title, categories: valueKeys.map((_, i) => `型号${i + 1}`), series: [{ name: "价格", valueKeys }] });

/** A deck whose numbers come from a file, a product card and an edit by hand, with an English translation, never published. */
async function draft() {
  const [owner] = await db.insert(users).values({ email: `${crypto.randomUUID()}@example.com`, name: "负责人林伟" }).returning();
  const [editor] = await db.insert(users).values({ email: `${crypto.randomUUID()}@example.com`, name: "编辑小王" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: crypto.randomUUID() }).returning();
  const [department] = await db.insert(departments).values({ orgId: org.id, name: "销售一部" }).returning();
  const [file] = await db.insert(knowledgeFiles).values({ orgId: org.id, name: "成本表 $1.xlsx", kind: "xlsx", uploadedBy: owner.id }).returning();
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: owner.id, departmentId: department.id, period: "2026-W51", kind: "slides", title: "给客户的报价", lang: "zh-CN", theme: "vault", markdown: MARKDOWN }).returning();
  await db.insert(deckSources).values({ deckId: deck.id, fileId: file.id });
  await db.insert(deckTranslations).values({ deckId: deck.id, lang: "en", markdown: ENGLISH });
  const cell = (at: string) => ({ kind: "cell" as const, fileId: file.id, sheet: "附件工作表", cell: at });
  const data: DeckData = {
    values: {
      price: value("price", 1180, { source: cell("B2"), edited: { by: editor.id, at: "2026-12-20T01:00:00Z", original: 1399 } }),
      card: value("card", 1050, { source: { kind: "card", cardId: "card-id", field: "priceRange", card: "K-200 内部卡片", file: "底价目录.pdf", page: 3, sheet: "卡片工作表" } }),
      unused: value("unused", 777.77, { label: "没用到的数字", source: cell("B9") }),
    },
    charts: { price: chart("price", "价格对比 $&", ["price", "card"]), untitled: chart("untitled", undefined, ["price"]), missing: chart("missing", undefined, ["card", "gone"]), unused: chart("unused", "没用到的图", ["unused"]) },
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
      const get = async (param: string | null) => slidesPage(row, { want: { param, cookie: undefined, header: null }, email: null, owner: false });
      return { zh: await get("zh-CN"), en: await get("en"), plain: await get(null) };
    },
  };
}

function assertPublic(html: string) {
  for (const s of SECRETS) assert.ok(!html.includes(s), `the source has ${s}`);
  assert.doesNotMatch(html.slice(0, html.indexOf("</head>")), /webdeck-data"|publishedAt/);
  assert.match(html, /<span class="wd-src" title="作者手写的引用">作者手写的引用<\/span>/);
  assert.match(html, /id=&quot;webdeck-data&quot; .{1,3} \$&amp; \$1/);
  assert.match(html, /&lt;span class=&quot;wd-src&quot; title=&quot;x&quot;&gt;x&lt;\/span&gt;/);
  assert.ok(html.includes('<script type="application/json" id="webdeck-data">{"mine":1}</script>'));
  assert.ok(html.includes("if (!calm()) each(s.querySelectorAll(&quot;.wd-v&quot;), count);"));
  assert.ok(!html.includes(COUNT_UP), "the numbers count up");
  const captions = [...html.matchAll(/<figcaption>(.*?)<\/figcaption>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
  assert.deepEqual(captions.map((c) => c.replace(/(缺少数据：|Missing data: )/, "missing ")), ["价格对比 $&amp;", "missing gone", "价格对比 $&amp;"]);
  assert.equal((html.match(/<figure class="wd-chart"/g) ?? []).length, 4);
}

test("a published page and its translation carry nothing internal, in the page or its source", async () => {
  const d = await draft();
  await d.publish();
  const { zh, en, plain } = await d.served();
  assert.deepEqual([zh.lang, en.lang, plain.lang], ["zh-CN", "en", "zh-CN"]);
  assert.match(en.html, /The offer for our edge banding machine/);
  for (const page of [zh, en, plain]) { assertPublic(page.html); assert.match(page.html, /id="wd-privacy"[\s\S]*id="wd-lang"[\s\S]*data-webdeck-tracker/); }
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

/** A page as it was stored then: the data block in <head>, the source names after each chart's title, and numbers that count up. */
const asStored = (html: string, { data, chips }: (typeof LEGACY)[keyof typeof LEGACY]) => {
  const names = chips.join(" ");
  return html
    .replace(/<script type="application\/json" id="webdeck-data">.*?<\/script>/, () => `<script type="application/json" id="webdeck-data">${data}</script>`)
    .replace("    swipeHints(s);\n", (line) => line + COUNT_UP)
    .replace(/(<figure class="wd-chart"[^>]*>)([\s\S]*?)(?:<figcaption>(.*?)<\/figcaption>)?<\/figure>/g, (_, open: string, drawing: string, caption = "") => {
      const [title, todo] = caption.startsWith("<span") ? ["", caption] : [caption, ""];
      return `${open}${drawing}<figcaption>${[title, names, todo].filter(Boolean).join(" ")}</figcaption></figure>`;
    });
};

async function storeAs(deckId: string, form: (typeof LEGACY)[keyof typeof LEGACY]) {
  const [pub] = await db.select().from(publications).where(eq(publications.deckId, deckId));
  for (const v of await db.select().from(deckVersions).where(eq(deckVersions.deckId, deckId))) await db.update(deckVersions).set({ html: asStored(v.html, form) }).where(eq(deckVersions.id, v.id));
  for (const l of await db.select().from(publicationLangs).where(eq(publicationLangs.publicationId, pub.id))) await db.update(publicationLangs).set({ html: asStored(l.html, form) }).where(eq(publicationLangs.id, l.id));
  return (await loadPublication(pub.slug))!.html;
}

for (const [name, form] of Object.entries(LEGACY)) {
  test(`a link published earlier (${name}) is served exactly as one published today, with nothing changed in the database`, async () => {
    const d = await draft();
    await d.publish();
    const today = await d.served();
    const old = await storeAs(d.deck.id, form);
    for (const s of ["1399", "没用到的图", form.chips[0], COUNT_UP]) assert.ok(old.includes(s), `the earlier form had ${s}`);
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
  await storeAs(d.deck.id, LEGACY["names only"]);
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

test("a version saved while editing names each chart's sources and was never published, so the first publish makes its own", async () => {
  const d = await draft();
  const saved = await createVersion(d.deck, d.org, MARKDOWN, d.owner.id, "AI", d.data);
  assert.match(saved.html, /class="wd-src" title="成本表 \$1\.xlsx"/);
  assert.match(saved.html, /class="wd-src" title="底价目录\.pdf"/);
  assert.equal((await d.publish()).version, saved.version + 1);
});
