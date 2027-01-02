import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { readerData, type DeckChart, type DeckData, type DeckValue, type ValueSource } from "@webdeck/deck";
import { db, withTransaction } from "./db";
import { decks, deckSources, deckTranslations, knowledgeFiles, members, orgs, publications, users } from "./db/schema";
import { SOURCE_KEPT } from "./slides/translations";
import { publicHtml } from "./public-html";
import { draftForReaders, loadPublication, publishDeck, renderDeckHtml, replaceDraft } from "./publish";
import { slidesPage } from "./reader-page";
import { replaceDeckData } from "./slides/store";

before(migrated);

type Source<K extends ValueSource["kind"]> = Required<Extract<ValueSource, { kind: K }>>;
type Edited = Required<NonNullable<DeckValue["edited"]>>;

const FILE = "标记文件名.xlsx";
const CARD_FILE = "标记卡片文件.pdf";
/** What a value or a chart may say to a reader. A field that is not listed here is internal. */
const FOR_READERS = new Set(["value", "unit", "display", "title", "categories", "name"]);
/** The kinds of source and calculation: words too common to look for in a page. */
const NOT_LOOKED_FOR = new Set(["kind", "op", "type"]);

/** `Required`: a field added to the data fails the type check here until it has a mark of its own. */
function marked(fileId: string): DeckData {
  const edited: Edited = { by: "标记编辑人", at: "2019-03-04T05:06:07Z", original: 909091 };
  const value = (key: string, n: number, source: ValueSource): Required<DeckValue> =>
    ({ key, label: `标记名称-${key}`, value: n, unit: "台", display: `${n} 台`, source, edited, origin: "标记来路" as "claude" });
  const cell: Source<"cell"> = { kind: "cell", fileId, sheet: "标记工作表", cell: "标记AB77" };
  const quote: Source<"quote"> = { kind: "quote", fileId: "标记已删文件编号", page: 909092, quote: "标记原文" };
  const card: Source<"card"> = { kind: "card", cardId: "标记卡片编号", field: "标记字段", card: "标记卡片名", file: CARD_FILE, page: 909093, sheet: "标记卡片表" };
  const derived: Source<"derived"> = { kind: "derived", op: "ratio", of: ["mark_cell", "mark_absent"] };
  const chart = (key: string, title: string, valueKeys: string[]): Required<DeckChart> => ({ key, type: "bar", title, categories: valueKeys.map((_, i) => `型号${i}`), series: [{ name: "数量", valueKeys }] });
  return {
    values: {
      mark_cell: value("mark_cell", 11, cell), mark_quote: value("mark_quote", 12, quote), mark_card: value("mark_card", 13, card),
      mark_derived: { ...value("mark_derived", 0, derived), value: "", display: "", label: "" },
      mark_unused: value("mark_unused", 909094, cell),
    },
    charts: { mark_chart: chart("mark_chart", "数量对比", ["mark_cell", "mark_quote", "mark_card", "mark_derived"]), mark_idle: chart("mark_idle", "标记没用的图", ["mark_unused"]) },
  };
}

/** Every internal field of the data, by its path. The unused number and chart are internal as a whole. */
function internals(x: unknown, path: string[] = []): [string, string][] {
  if (x && typeof x === "object") return Object.entries(x).flatMap(([k, v]) => internals(v, [...path, k]));
  const field = path.findLast((p) => !/^\d+$/.test(p))!;
  const unused = path.includes("mark_unused") || path.includes("mark_idle");
  if (x === null || x === "" || NOT_LOOKED_FOR.has(field) || (FOR_READERS.has(field) && (!unused || !/^(?:标记|909)/.test(String(x))))) return [];
  return [[path.join("."), String(x)]];
}

const MARKDOWN = [
  "<!-- 标记注释 {{v:mark_cell}} -->\n# 报价 {{v:mark_cell}}\n\n{{chart:mark_chart}}\n\n率 {{v:mark_derived}}，运费 {{v:mark_absent}}，图 {{chart:mark_nochart}}",
  "## 第二页<!-- 标记注释 -->\n\n- {{v:mark_quote}}\n- {{v:mark_card}}\n\n???\n备注 {{v:mark_cell}}<!-- 标记注释 -->\n\n{{chart:mark_chart}}",
].join("\n\n---\n\n");

async function draft() {
  const [owner] = await db.insert(users).values({ email: `${crypto.randomUUID()}@example.com`, name: "标记负责人" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: crypto.randomUUID() }).returning();
  await db.insert(members).values({ orgId: org.id, userId: owner.id, role: "admin" });
  const [file] = await db.insert(knowledgeFiles).values({ orgId: org.id, name: FILE, kind: "xlsx", uploadedBy: owner.id }).returning();
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: owner.id, kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: MARKDOWN }).returning();
  await db.insert(deckSources).values({ deckId: deck.id, fileId: file.id });
  await db.insert(deckTranslations).values({ deckId: deck.id, sourceMarkdown: deck.markdown, sourceVersionId: SOURCE_KEPT, lang: "en", markdown: MARKDOWN.replace("# 报价", "# The offer").replace("第二页", "Page two") });
  const data = marked(file.id);
  await replaceDeckData(deck.id, data, db);
  return { deck, org, owner, data };
}

/** Every page someone outside the studio can get of these slides, by how they get it. */
async function readerPages({ deck, org, owner, data }: Awaited<ReturnType<typeof draft>>) {
  const english = { ...deck, lang: "en", markdown: (await db.select().from(deckTranslations).where(eq(deckTranslations.deckId, deck.id)))[0].markdown };
  await publishDeck(deck, org, owner.id);
  const [pub] = await db.select().from(publications).where(eq(publications.deckId, deck.id));
  const row = (await loadPublication(pub.slug))!;
  const link = async (param: string) => (await slidesPage(row, { want: { param, cookie: undefined, header: null }, email: null, visit: null })).html;
  return {
    link: await link("zh-CN"), "link in English": await link("en"), stored: row.html,
    // the data as it is in memory: the database keeps only the fields it has columns for
    "rendered from the data": renderDeckHtml(deck, org, MARKDOWN, { for: "readers", data: readerData(data) }).html,
    "presenting, download and PDF": await draftForReaders(deck, org), "a language of the draft": await draftForReaders(english, org),
    "download and PDF with sources": await draftForReaders(deck, org, { sources: true }),
  };
}

test("no page a reader can get carries an internal field, a key, a comment or an editing mark", async () => {
  const d = await draft();
  const fields = [...internals(d.data), ["owner", "标记负责人"], ["comment", "标记注释"], ["absent value", "mark_absent"], ["absent chart", "mark_nochart"]];
  assert.ok(fields.length > 40);
  for (const [how, html] of Object.entries(await readerPages(d))) {
    const allowed = how.endsWith("with sources") ? [FILE, CARD_FILE] : [];
    const found = fields.filter(([, text]) => !allowed.includes(text) && html.includes(text));
    assert.deepEqual(found, [], how);
    assert.doesNotMatch(html, /data-key=|data-wd-(?:at|raw)=/, how);
    assert.match(html, /11 台[\s\S]*数量对比/, how);
  }
});

test("naming the sources adds their names under the charts and nothing else", async () => {
  const { deck, org } = await draft();
  const plain = await draftForReaders(deck, org);
  const named = await draftForReaders(deck, org, { sources: true });
  const chips = ` <span class="wd-src" title="${FILE}">${FILE}</span> <span class="wd-src" title="${CARD_FILE}">${CARD_FILE}</span>`;
  assert.equal(named.split(chips).length, 3, "both times the chart is shown");
  assert.equal(named.replaceAll(chips, ""), plain);
  assert.doesNotMatch(named, /文件已删除/);
});

test("the people working on the page still see file names, keys, comments and editing marks", async () => {
  const { deck, org, owner, data } = await draft();
  const { version: saved } = await withTransaction((tx) => replaceDraft(deck, org, owner.id, "kept:before-ai", { markdown: MARKDOWN, data, note: "AI" }, tx));
  const studio = renderDeckHtml(deck, org, MARKDOWN, { for: "studio", data, fileNames: {}, editable: true }).html;
  for (const text of [`title="${FILE}"`, 'title="文件已删除"', "缺少数据：mark_derived", "缺少数据：mark_absent", 'data-key="mark_chart"', "<!-- 标记注释"]) assert.ok(saved.html.includes(text), text);
  assert.match(studio, /data-wd-at="[\s\S]*data-wd-raw="/);
});

test("a page rendered for readers needs no cleaning when it is served: only its publish data comes off", async () => {
  const { deck, org, data } = await draft();
  for (const lang of ["zh-CN", "en"]) {
    const page = (publishedAt?: Date) => renderDeckHtml({ ...deck, lang }, org, MARKDOWN, { for: "readers", data: readerData(data), publishedAt }).html;
    assert.equal(publicHtml(page(new Date()), data), page());
  }
});

test("a link published when a split column grew with its content is served with a column that does not", async () => {
  const { deck, org, data } = await draft();
  const page = renderDeckHtml(deck, org, MARKDOWN, { for: "readers", data: readerData(data) }).html;
  const grows = "\n  body.wd-web .slide.split { grid-template-columns: 1fr; }\n";
  const stored = page.replace(/(?:\n {2}body\.wd-web \.slide(?: table)? \{ overflow-wrap: [^}]*\})*\n {2}body\.wd-web \.slide\.split \{ grid-template-columns: [^}]*\}\n/, grows);
  assert.ok(stored.includes(grows));
  assert.ok(!publicHtml(stored, data).includes(grows));
  assert.equal(publicHtml(stored, data), page);
});

test("only these files render for the studio or read stored pages; anything else a page is sent from goes through draftForReaders or publishing", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const files = ["app", "components", "lib"].flatMap((dir) => readdirSync(root + dir, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$/.test(f)).sort();
  const using = (pattern: RegExp) => files.filter((f) => pattern.test(readFileSync(root + f, "utf8")));
  assert.deepEqual(using(/for: "studio"|\bbuildDeck\(/), [
    "app/api/projects/[id]/cover/route.ts", // thumbnails on the company's own project list
    "components/slides-studio.tsx",
    "lib/publish.ts",
    "lib/slides/plain-text.ts", // looks in the browser whether a pasted line shows every character, and sends nothing
  ]);
  assert.deepEqual(using(/deckVersions\.html|publicationLangs\.html/), [
    "app/(admin)/pages/actions.ts", "app/(studio)/pages/[id]/answers-panel.tsx", // free pages
    "app/(studio)/slides/[id]/page.tsx", // compared with the draft, never sent
    "app/api/pages/doc/[token]/route.ts", // free pages; serveDoc cleans a reader's copy
    "lib/projects-query.ts", // compared with the draft, never sent
    "lib/publish.ts",
    "lib/slides/publishing.ts", "lib/slides/store.ts", // compared, never sent
    "lib/slides/versions.ts", // the database looks for the publish mark; no page leaves it
  ]);
});
