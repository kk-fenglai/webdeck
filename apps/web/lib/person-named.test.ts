// A project's name once a person gave it: no AI turn, new cover or earlier version changes it. A name nobody chose follows the cover.
import { call, turn, model, who } from "./test-turns";
import { actAs } from "./test-session";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { asc, eq } from "drizzle-orm";
import { db } from "./db";
import { accountUsage, decks, deckVersions } from "./db/schema";
import { documentTitle } from "./public-html";
import { coverTitle, provisionalTitle } from "./first-turn";
import { markOf } from "./slides/draft";

// the server of ./test-turns plays the model
delete process.env.WEBDECK_AI_MOCK;
let slides: typeof import("../app/(admin)/slides/actions");
let pages: typeof import("../app/(admin)/pages/actions");
// on first use: ./test-turns sets the model's address, which is read when they are loaded
beforeEach(async () => { [slides, pages] = await Promise.all([import("../app/(admin)/slides/actions"), import("../app/(admin)/pages/actions")]); await db.delete(accountUsage); });

type Kind = "slides" | "page";
const SAID = "给客户做一份报价";
const html = (title: string) => `<!DOCTYPE html><html lang="zh-CN"><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`;
const ANSWER = {
  slides: (title: string) => `<lang>zh-CN</lang>\n<data>{"values":[],"charts":[]}</data>\n<slide>\n# ${title}\n</slide>\n<reply-lang>zh-CN</reply-lang>\n<reply>写好了</reply>`,
  page: (title: string) => `${html(title)}\n<reply-lang>zh-CN</reply-lang>\n<reply>写好了</reply>`,
};
const me = <T>(run: () => Promise<T>) => actAs(who().user.id, run).then((r) => r.value as T);
const read = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
const name = async (id: string) => (await read(id)).title;
const versions = (id: string) => db.select().from(deckVersions).where(eq(deckVersions.deckId, id)).orderBy(asc(deckVersions.version));

/** `auto`: the home page's box, where a sentence is typed and no name. Otherwise the window for a new project, with its name field. */
async function made(kind: Kind, title: string, auto = false): Promise<string> {
  const input = auto ? { title, auto } : { title };
  const r = await me(() => (kind === "page" ? pages.startPage(who().org.id, input) : slides.startReport(who().org.id, input)));
  assert.ok("id" in r, JSON.stringify(r));
  return r.id;
}
/** The AI writes the whole project with `title` on its cover. */
async function writes(kind: Kind, id: string, title: string, message = SAID) {
  await turn(kind, id, { answer: ANSWER[kind](title), message });
  const deck = await read(id);
  const own = kind === "slides" ? coverTitle(deck.markdown) : documentTitle((await versions(id)).at(-1)!.html);
  assert.equal(own, title, "the AI's text was saved");
}
/** Renames in the info dialog, which said `was` when it was opened. */
async function renames(kind: Kind, id: string, now: string, was?: string) {
  const edits = { title: { was: was ?? await name(id), now } };
  const r = await me(() => (kind === "page" ? pages.updatePageInfo(id, edits) : slides.updateReportInfo(id, edits)));
  assert.ok(r.ok, JSON.stringify(r));
}
async function restores(kind: Kind, id: string, version: number) {
  const r = kind === "slides" ? await me(async () => slides.restoreSlidesVersion(id, version, markOf((await read(id)).markdown)))
    : await me(async () => pages.restorePageVersion(id, (await versions(id))[version - 1].id));
  assert.ok(r.ok, JSON.stringify(r));
}
async function types(id: string, markdown: string) {
  const r = await me(async () => slides.saveReportText(id, markdown, markOf((await read(id)).markdown)));
  assert.ok(r.ok, JSON.stringify(r));
}

for (const kind of ["slides", "page"] as const) {
  test(`${kind}: a name given while the AI writes stays`, async () => {
    const id = await made(kind, provisionalTitle(SAID), true);
    model.meanwhile = () => renames(kind, id, "给 Müller 的报价");
    try { await writes(kind, id, "保温杯报价"); } finally { model.meanwhile = null; }
    assert.equal(await name(id), "给 Müller 的报价");
    await writes(kind, id, "保温杯新报价");
    assert.equal(await name(id), "给 Müller 的报价", "and in the next turn");
  });

  test(`${kind}: a name typed for a new project stays, also when the cover says the same`, async () => {
    const id = await made(kind, "橱柜方案");
    await writes(kind, id, "橱柜方案");
    await writes(kind, id, "橱柜方案（精简版）");
    assert.equal(await name(id), "橱柜方案");
    await restores(kind, id, 1);
    await restores(kind, id, 2);
    assert.equal(await name(id), "橱柜方案");
  });

  test(`${kind}: a name typed for a new project stays, also when it is what the request says`, async () => {
    const id = await made(kind, SAID);
    await writes(kind, id, "保温杯报价");
    assert.equal(await name(id), SAID);
  });

  test(`${kind}: a name changed in the info dialog stays, also when it is the cover's`, async () => {
    const id = await made(kind, provisionalTitle(SAID), true);
    await writes(kind, id, "保温杯报价");
    await renames(kind, id, "别的名字");
    await renames(kind, id, "保温杯报价");
    await writes(kind, id, "保温杯新报价");
    assert.equal(await name(id), "保温杯报价");
    await restores(kind, id, 1);
    await restores(kind, id, 2);
    assert.equal(await name(id), "保温杯报价");
  });

  test(`${kind}: a name saved in the info dialog stays, also when the project already goes by it`, async () => {
    // opened before the AI gave the project the same name, and after
    for (const was of [SAID, "保温杯报价"]) {
      const id = await made(kind, provisionalTitle(SAID), true);
      await writes(kind, id, "保温杯报价");
      await renames(kind, id, "保温杯报价", was);
      await writes(kind, id, "保温杯新报价");
      assert.equal(await name(id), "保温杯报价", `opened when it said ${was}`);
    }
  });

  test(`${kind}: a name a person gave stays when the conversation asks for a title`, async () => {
    const id = await made(kind, provisionalTitle(SAID), true);
    await renames(kind, id, "给 Müller 的报价");
    await writes(kind, id, "春季新品", "标题叫春季新品，三款产品");
    assert.equal(await name(id), "给 Müller 的报价");
    await writes(kind, id, "夏季新品", "标题改成「夏季新品」");
    assert.equal(await name(id), "给 Müller 的报价");
  });

  test(`${kind}: a name nobody chose follows the cover, through turns and earlier versions`, async () => {
    const id = await made(kind, provisionalTitle(SAID), true);
    assert.equal(await name(id), SAID);
    await writes(kind, id, "保温杯报价");
    assert.equal(await name(id), "保温杯报价");
    await writes(kind, id, "保温杯新报价");
    assert.equal(await name(id), "保温杯新报价");
    await restores(kind, id, 1);
    assert.equal(await name(id), "保温杯报价");
  });

  test(`${kind}: a title asked for in the conversation stays until another one is asked for`, async () => {
    const said = "给德国客户做报价，标题叫春季新品，三款产品";
    const id = await made(kind, provisionalTitle(said), true);
    await writes(kind, id, "春季新品", said);
    await writes(kind, id, "春季新品 2026", "精简一下");
    assert.equal(await name(id), "春季新品");
    await writes(kind, id, "夏季新品", "标题改成「夏季新品」");
    assert.equal(await name(id), "夏季新品");
    await restores(kind, id, 1);
    assert.equal(await name(id), "夏季新品", "an earlier version is not another title asked for");
  });

  test(`${kind}: a name given through the connector is a person's`, async () => {
    const id = await made(kind, provisionalTitle(SAID), true);
    await writes(kind, id, "保温杯报价");
    const { revision } = await call("read_page", { id });
    await call("update_page", { id, revision, title: "保温杯报价" });
    await writes(kind, id, "保温杯新报价");
    assert.equal(await name(id), "保温杯报价");
  });

  test(`${kind}: a page the connector has written is named by the title it was given, or else by its cover`, async () => {
    for (const [title, expected] of [["橱柜方案", "橱柜方案"], [undefined, "橱柜方案（精简版）"]] as const) {
      const work: (() => Promise<void>)[] = [];
      model.answer = ANSWER[kind]("橱柜方案");
      const { id } = await call("generate_page", { kind, instruction: SAID, user_agreed: true, ...(title ? { title } : {}) }, (w) => { work.push(w); });
      await actAs(who().user.id, async () => { for (const w of work) await w(); });
      assert.equal(await name(id), "橱柜方案");
      await writes(kind, id, "橱柜方案（精简版）");
      assert.equal(await name(id), expected);
    }
  });
}

/** Requests that name the title of one part, with no slide chosen: what the project is called is not in them. */
const OF_A_PART: [Kind, string, string][] = [
  ["slides", "最后加一页，标题叫「联系我们」", "联系我们"],
  ["slides", "再加一页，标题叫联系我们", "联系我们"],
  ["slides", "最后一页，标题改成「联系我们」", "联系我们"],
  ["slides", "在参数后面加一张图表，标题是「月销量」", "月销量"],
  ["slides", 'Add a slide at the end with the title "Contact us"', "Contact us"],
  ["page", "加一个表格，标题叫「规格一览」", "规格一览"],
  ["page", "价格那一块，标题改成「价格一览」", "价格一览"],
  ["page", 'In the pricing section, change the title to "Plans"', "Plans"],
  ["page", "页面最下面加一段联系方式，标题叫「联系我们」", "联系我们"],
];
/** What the AI answers when it leaves the cover alone and puts `part` further down. */
const withPart = (kind: Kind, cover: string, part: string) =>
  kind === "slides" ? ANSWER.slides(cover).replace("</slide>", `</slide>\n<slide>\n# ${part}\n</slide>`) : ANSWER.page(cover).replace("</body>", `<h2>${part}</h2></body>`);
const PART = "最后加一页，标题叫「联系我们」";
/** The AI answers with a project that has that part, and no title of its own yet. */
async function untitled(kind: Kind, id: string, message: string) {
  const answer = kind === "slides" ? withPart(kind, "[[待确认：公司名]]", "联系我们") : withPart(kind, "x", "联系我们").replace("<title>x</title>", "");
  await turn(kind, id, { answer, message });
  const own = kind === "slides" ? coverTitle((await read(id)).markdown) : documentTitle((await versions(id)).at(-1)!.html);
  assert.equal(own, null, "the AI's text has no title");
}
for (const [kind, said, part] of OF_A_PART) {
  test(`${kind}: the project goes on following its cover after "${said}"`, async () => {
    const id = await made(kind, provisionalTitle(SAID), true);
    await writes(kind, id, "保温杯报价");
    await turn(kind, id, { answer: withPart(kind, "保温杯报价", part), message: said });
    assert.ok((kind === "slides" ? (await read(id)).markdown : (await versions(id)).at(-1)!.html).includes(part), "the AI wrote the part");
    assert.equal(await name(id), "保温杯报价");
    await writes(kind, id, "餐桌报价", "精简一下");
    assert.equal(await name(id), "餐桌报价");
  });
}

for (const kind of ["slides", "page"] as const) {
  test(`${kind}: a cover without a title leaves the name as it is, whatever a new part is called, until it has one`, async () => {
    for (const before of [null, "保温杯报价"]) {
      const id = await made(kind, provisionalTitle(SAID), true);
      if (before) await writes(kind, id, before);
      await untitled(kind, id, SAID);
      await untitled(kind, id, PART);
      assert.equal(await name(id), before ?? SAID);
      await writes(kind, id, "餐桌报价", "精简一下");
      assert.equal(await name(id), "餐桌报价");
    }
  });

  test(`${kind}: a name a person gave stays through requests for a title, with and without one on the cover`, async () => {
    const said = "给客户做一份报价，标题叫「保温杯报价」";
    const id = await made(kind, provisionalTitle(said), true);
    await renames(kind, id, "给 Müller 的报价");
    await writes(kind, id, "保温杯报价", said);
    await turn(kind, id, { answer: withPart(kind, "保温杯报价", "联系我们"), message: PART });
    await untitled(kind, id, PART);
    await writes(kind, id, "春季新品", "标题改成「春季新品」");
    assert.equal(await name(id), "给 Müller 的报价");
  });

  test(`${kind}: a title asked for the whole project becomes its name, and stays`, async () => {
    const id = await made(kind, provisionalTitle(SAID), true);
    await writes(kind, id, "保温杯报价");
    await writes(kind, id, "春季新品", "标题改成「春季新品」");
    assert.equal(await name(id), "春季新品");
    await writes(kind, id, "春季新品 2027", "精简一下");
    assert.equal(await name(id), "春季新品");
  });
}

test("a title asked for on another slide than the cover is not the project's name, which goes on following the cover", async () => {
  const id = await made("slides", provisionalTitle(SAID), true);
  await writes("slides", id, "保温杯报价");
  await types(id, "# 保温杯报价\n\n---\n\n# 参数\n");
  await turn("slides", id, { answer: ANSWER.slides("产品参数").replace("<slide>", '<slide replace="2">'), message: "标题改成「产品参数」", slideIndex: 1 });
  assert.match((await read(id)).markdown, /# 保温杯报价[^]*# 产品参数/, "the AI changed the second slide");
  assert.equal(await name(id), "保温杯报价");
  await types(id, "# 餐桌报价\n\n---\n\n# 产品参数\n");
  assert.equal(await name(id), "餐桌报价");
  await turn("slides", id, { answer: ANSWER.slides("春季新品").replace("<slide>", '<slide replace="1">'), message: "标题改成「春季新品」", slideIndex: 0 });
  assert.equal(await name(id), "春季新品", "asked for on the cover, it is");
});

test("a title asked for on another slide does not keep the project from following its cover, also when it is the project's name or the cover's next one", async () => {
  for (const [asked, covers] of [["保温杯报价", ["餐桌报价"]], ["产品参数", ["产品参数", "餐桌报价"]]] as const) {
    const id = await made("slides", provisionalTitle(SAID), true);
    await writes("slides", id, "保温杯报价");
    await types(id, "# 保温杯报价\n\n---\n\n# 参数\n");
    await turn("slides", id, { answer: ANSWER.slides(asked).replace("<slide>", '<slide replace="2">'), message: `标题改成「${asked}」`, slideIndex: 1 });
    assert.equal(await name(id), "保温杯报价");
    for (const cover of covers) { await types(id, `# ${cover}\n`); assert.equal(await name(id), cover); }
  }
});

test("typing another cover changes a name nobody chose, and no other", async () => {
  const auto = await made("slides", provisionalTitle(SAID), true);
  const named = await made("slides", "保温杯报价");
  for (const id of [auto, named]) { await writes("slides", id, "保温杯报价"); await types(id, "# 餐桌报价\n"); }
  assert.equal(await name(auto), "餐桌报价");
  assert.equal(await name(named), "保温杯报价");
});

test("a finished page that was uploaded goes by its <title> until a person names it", async () => {
  const r = await me(() => pages.importPage(who().org.id, { html: html("展会邀请") }));
  assert.ok("id" in r, JSON.stringify(r));
  await writes("page", r.id, "展会邀请 2027");
  assert.equal(await name(r.id), "展会邀请 2027");
  await renames("page", r.id, "给老客户的邀请");
  await writes("page", r.id, "邀请函");
  assert.equal(await name(r.id), "给老客户的邀请");
});
