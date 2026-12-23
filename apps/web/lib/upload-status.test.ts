// What the knowledge base says about an upload, from the click to the last card: the real form and the real note in React,
// the real actions, routes and page, on a real database. No browser: React gets a container that only listens, so what it
// looks like, and how Next.js puts a new page in place, are not covered here.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { afterEach, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { act, createElement, isValidElement, type ComponentType, type FormEvent, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { knowledgeFiles, members, orgs, users } from "./db/schema";

const WORKING = /being read|in the background|正在后台/i;
const MINUTE = 60_000;
const PRICES = "Model,Price\nK-200,1180\n";

type Props = Record<string, unknown> & { children?: ReactNode };
type Row = Partial<typeof knowledgeFiles.$inferInsert>;
let client: typeof import("react-dom/client");
let actions: typeof import("../app/(admin)/knowledge/actions");
let page: typeof import("../app/(admin)/knowledge/page");
let UploadForm: typeof import("../app/(admin)/knowledge/upload-form").UploadForm;
let uploads: typeof import("../app/api/uploads/route");
before(async () => {
  await migrated();
  client = await import("react-dom/client");
  actions = await import("../app/(admin)/knowledge/actions");
  page = await import("../app/(admin)/knowledge/page");
  ({ UploadForm } = await import("../app/(admin)/knowledge/upload-form"));
  uploads = await import("../app/api/uploads/route");
  await db.insert(users).values([{ id: "a", email: "a@example.com", lang: "en" }, { id: "z", email: "z@example.com", lang: "zh" }, { id: "x", email: "x@example.com", lang: "en" }]);
  await db.insert(orgs).values([{ id: "org", name: "Kaiyue", slug: "kaiyue" }, { id: "other", name: "Other", slug: "other" }]);
  await db.insert(members).values([{ orgId: "org", userId: "a", role: "admin" }, { orgId: "org", userId: "z", role: "admin" }, { orgId: "other", userId: "x", role: "admin" }]);
});
beforeEach(() => db.delete(knowledgeFiles));
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; mock.timers.reset(); });

const add = async (row: Row = {}) => (await db.insert(knowledgeFiles).values({ orgId: "org", name: "prices.csv", kind: "csv", uploadedBy: "a", ...row }).returning())[0];
const names = async () => (await db.select().from(knowledgeFiles)).map((f) => f.name).sort();
const router = { refresh() {}, replace() {}, push() {} } as unknown as AppRouterInstance;
const inRouter = (node: ReactNode, r = router) => createElement(AppRouterContext.Provider, { value: r }, node);

/** The page as the server makes it for `who`, at an address with this query. */
const knowledgePage = async (query: Record<string, string> = {}, who = "a") => (await actAs(who, () => page.default({ searchParams: Promise.resolve(query) }))).value!;
const words = (node: ReactNode) => renderToStaticMarkup(inRouter(node)).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&[a-z#0-9]+;/g, " ").replace(/\s+/g, " ");
const screen = async (query?: Record<string, string>, who?: string) => words(await knowledgePage(query, who));

function find(node: ReactNode, is: (e: ReactElement<Props>) => boolean): ReactElement<Props> | undefined {
  if (Array.isArray(node)) { for (const n of node) { const hit = find(n, is); if (hit) return hit; } return undefined; }
  if (!isValidElement<Props>(node)) return undefined;
  return is(node) ? node : find(node.props.children, is);
}

/** Runs a component in React and keeps what it drew last. */
async function mount<P extends object>(Component: (props: P) => ReactNode, props: P, r = router) {
  const window = Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }), document = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, { window, document });
  let drawn: ReactNode = null;
  const Probe = (p: P) => { drawn = Component(p); return null; };
  const listened = { nodeType: 9, nodeName: "#document", addEventListener() {}, removeEventListener() {} };
  const root = client.createRoot({ nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: listened, addEventListener() {}, removeEventListener() {} } as unknown as Element);
  const show = (p: P | null) => (Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }), act)(async () => root.render(p && inRouter(createElement(Probe as ComponentType<P>, p), r)));
  await show(props);
  const close = async () => { await show(null); Reflect.deleteProperty(globalThis, "window"); Reflect.deleteProperty(globalThis, "document"); };
  return { drawn: () => drawn, show, close, document };
}

const drawnAgain = () => new Promise((r) => setTimeout(r, 20));
const file = (name: string, content = PRICES) => new File([content], name, { type: "text/csv" });
/** The upload form with someone at it. A browser forgets the chosen files only when the file input is replaced. */
async function openForm(o: { lose?: string[]; errorShown?: boolean; r?: AppRouterInstance } = {}) {
  const during: string[] = [];
  const form = await mount(UploadForm, { space: "org", errorShown: !!o.errorShown }, o.r);
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    await drawnAgain();
    during.push(words(form.drawn()));
    if (url === "/api/uploads") return uploads.POST(new NextRequest("http://localhost:3000/api/uploads", { method: "POST", body: init.body }));
    if (o.lose?.includes((init.body as File).name)) throw new TypeError("Failed to fetch");
    return uploads.PUT(new NextRequest(url, { method: "PUT", body: await (init.body as File).arrayBuffer() }));
  }) as typeof fetch;
  let chosen: File[] = [], input: unknown;
  const picker = () => find(form.drawn(), (e) => e.props.name === "files")!.key;
  const Real = globalThis.FormData;
  const button = () => find(form.drawn(), (e) => e.type === "button")!;
  return {
    during, close: form.close, says: () => words(form.drawn()), button: () => ({ text: words(button()).trim(), off: !!button().props.disabled }),
    async choose(...files: File[]) {
      Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
      chosen = files; input = picker();
      await act(async () => (form.drawn() as ReactElement<{ onChange?: (e: unknown) => void }>).props.onChange?.({ target: { name: "files" } }));
    },
    async click(who = "a") {
      if (picker() !== input) chosen = [];
      const files = chosen.length ? chosen : [new File([], "")];
      globalThis.FormData = class extends Real { constructor() { super(); for (const f of files) this.append("files", f); } };
      const submit = (form.drawn() as ReactElement<{ onSubmit: (e: FormEvent) => Promise<void> }>).props.onSubmit;
      // outside act, which would hold back what the form draws meanwhile
      Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
      try { await actAs(who, () => submit({ preventDefault() {}, currentTarget: {} } as unknown as FormEvent)); await drawnAgain(); } finally { globalThis.FormData = Real; }
    },
  };
}

test("the button says uploading only while files are on their way, and the same files are not sent twice", async () => {
  const f = await openForm();
  await f.choose(file("a.csv"), file("b.csv"));
  await f.click();
  assert.ok(f.during.length === 4 && f.during.every((s) => /Uploading…/.test(s)), f.during.join("\n"));
  assert.deepEqual(f.button(), { text: "Upload and extract", off: false });
  assert.deepEqual(await names(), ["a.csv", "b.csv"]);
  await f.click();
  assert.deepEqual(await names(), ["a.csv", "b.csv"]);
  await f.close();
});

test("an upload the server does not answer: the button works again and the form says what to do", async () => {
  const f = await openForm();
  await f.choose(file("a.csv"));
  const insert = db.insert.bind(db) as (table: unknown) => unknown;
  // the file itself arrives; what fails is recording it
  const broken = mock.method(db, "insert", (table: unknown) => { if (table === knowledgeFiles) throw new Error("MARK connection lost"); return insert(table); });
  try { await f.click().catch(() => {}); } finally { broken.mock.restore(); }
  assert.deepEqual(f.button(), { text: "Upload and extract", off: false });
  assert.match(f.says(), /can.t tell whether the files arrived.*missing from the list/);
  assert.doesNotMatch(f.says(), /MARK/);
  await f.close();
});

test("no file chosen: the form asks for one, until one is chosen", async () => {
  const f = await openForm();
  await f.choose();
  await f.click();
  assert.match(f.says(), /Choose a file first/);
  await f.choose(file("a.csv"));
  assert.doesNotMatch(f.says(), /Choose a file first/);
  await f.close();
});

test("an empty file is named with the reason, alone and beside one that is fine", async () => {
  const f = await openForm();
  await f.choose(file("empty.csv", ""));
  await f.click();
  assert.match(f.says(), /empty\.csv · The file is empty/);
  assert.deepEqual([f.button().off, await names()], [false, []]);
  await f.choose(file("empty.csv", ""), file("a.csv"));
  await f.click();
  assert.match(f.says(), /empty\.csv · The file is empty/);
  assert.deepEqual(await names(), ["a.csv"]);
  await f.close();
});

test("some files arrive and some do not: the lost ones stay named while the page says the others are being read", async () => {
  const f = await openForm({ lose: ["lost.csv"] });
  await f.choose(file("lost.csv"), file("a.csv"));
  await f.click();
  assert.match(f.says(), /lost\.csv · Upload failed/);
  assert.deepEqual([f.button().off, await names()], [false, ["a.csv"]]);
  await db.update(knowledgeFiles).set({ status: "extracting", updatedAt: new Date() });
  assert.match(await screen(), WORKING);
  assert.match(f.says(), /lost\.csv · Upload failed/);
  await f.close();
});

test("the error of something done before leaves the page once an upload has arrived", async () => {
  const to: string[] = [], r = { ...router, replace: (href: string) => { to.push(href); } } as AppRouterInstance;
  for (const errorShown of [false, true]) {
    const f = await openForm({ errorShown, r });
    await f.choose(file("a.csv"));
    await f.click();
    await f.close();
  }
  assert.deepEqual(to, ["/knowledge"]);
});

test("a file gone from storage before the server read it is named too", async () => {
  const { value } = await actAs("a", async () => actions.addUploads("org", ["org/nothing/gone.csv"]));
  assert.deepEqual(value, { missing: ["org/nothing/gone.csv"] });
});

test("whether files are being read is what their status says, whatever the address", async () => {
  await add({ status: "ready", cardsExtracted: 3 });
  await add({ status: "failed" });
  const addresses: Record<string, string>[] = [{}, { queued: "1" }, { queued: "2", tab: "files" }];
  for (const query of addresses) for (const who of ["a", "z"]) assert.doesNotMatch(await screen(query, who), WORKING);
  for (const status of ["uploaded", "extracting"] as const) {
    const { id } = await add({ status });
    for (const who of ["a", "z"]) assert.match(await screen({}, who), WORKING);
    await db.delete(knowledgeFiles).where(eq(knowledgeFiles.id, id));
  }
});

test("a file that gave no cards is not called done, and why is said once", async () => {
  await add({ status: "ready", cardsExtracted: 0, pages: [{ page: 1, text: "A1=Hello" }] });
  const en = await screen(), zh = await screen({}, "z");
  assert.doesNotMatch(en, /Done|0 cards/);
  assert.doesNotMatch(zh, /已完成|0 张卡片/);
  assert.match(en, /No cards found/);
  assert.match(zh, /没有整理出卡片/);
  assert.equal(en.split("No product header row was found").length, 2);
  await db.update(knowledgeFiles).set({ cardsExtracted: 2 });
  assert.match(await screen(), /Done · 2 cards/);
});

test("a file whose extraction was cut off is not called being extracted for ever, and can be extracted again", async () => {
  const f = await add({ status: "extracting", updatedAt: new Date(Date.now() - 10 * MINUTE), pages: [{ page: 1, text: "A1=Model | B1=Price\nA2=K-200 | B2=1180" }] });
  const cut = await screen();
  assert.doesNotMatch(cut, WORKING);
  assert.doesNotMatch(cut, /Extracting…/);
  assert.match(cut, /Interrupted.*Re-extract/);
  assert.match(await screen({}, "z"), /抽取中断.*重新抽取/);
  // a job is stopped by the server once the page's own limit is over, so none is given up on before that
  await db.update(knowledgeFiles).set({ updatedAt: new Date(Date.now() - page.maxDuration * 1000) });
  assert.match(await screen(), WORKING);

  await db.update(knowledgeFiles).set({ updatedAt: new Date(Date.now() - 10 * MINUTE) });
  const data = new FormData();
  data.set("fileId", f.id);
  // the page comes back before the extraction has begun
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  const { to } = await actAs("a", () => {
    (workAsyncStorage.getStore() as unknown as { afterContext: object }).afterContext = { after() {} };
    return actions.reextract("org", data);
  });
  assert.equal(`${to!.pathname}${to!.search}`, "/knowledge");
  assert.match(await screen(), WORKING);
});

test("a file waits for as long as the ones before it move on", async () => {
  await add({ name: "second.pdf", kind: "pdf", status: "uploaded", updatedAt: new Date(Date.now() - 20 * MINUTE) });
  const first = await add({ name: "first.pdf", kind: "pdf", status: "extracting", createdAt: new Date(Date.now() - 21 * MINUTE) });
  assert.match(await screen(), /Queued/);
  await db.update(knowledgeFiles).set({ updatedAt: new Date(Date.now() - 20 * MINUTE) }).where(eq(knowledgeFiles.id, first.id));
  assert.doesNotMatch(await screen(), /Queued|Extracting…/);
});

test("a file that was cut off while it waited stays so when another is uploaded, and those who ask are told the same as the page", async () => {
  const ago = (minutes: number) => { const at = new Date(Date.now() - minutes * MINUTE); return { createdAt: at, updatedAt: at }; };
  await add({ name: "old.pdf", kind: "pdf", status: "uploaded", ...ago(20) });
  // the first of a batch waits while the server still reads the others, for as long as the page's limit lets it
  await add({ name: "first.csv", status: "uploaded", ...ago(page.maxDuration / 60) });
  const last = await add({ name: "last.csv", status: "uploaded" });
  const { FollowProgress } = await import("../app/(admin)/knowledge/follow-progress");
  const { GET } = await import("../app/api/knowledge/route");
  const asked = async () => ((await (await actAs("a", () => GET(new NextRequest("http://localhost:3000/api/knowledge?space=org")))).value!.json()) as { mark: string }).mark;
  const shown = find(await knowledgePage(), (e) => e.type === FollowProgress)!.props;
  const text = await screen();
  assert.match(text, /last\.csv.*Queued.*first\.csv.*Queued.*old\.pdf.*Interrupted/);
  assert.deepEqual([shown.files, shown.mark], [2, await asked()]);
  await db.update(knowledgeFiles).set({ status: "ready", cardsExtracted: 1 }).where(eq(knowledgeFiles.id, last.id));
  assert.match(await screen(), /old\.pdf.*Interrupted/);
});

/** Someone with the page open: every `tick` is a few seconds, and a refresh brings the page as the server has it then. */
async function watching(who = "a") {
  mock.timers.enable({ apis: ["setInterval"] });
  const { FollowProgress } = await import("../app/(admin)/knowledge/follow-progress");
  const { GET } = await import("../app/api/knowledge/route");
  type P = Parameters<typeof FollowProgress>[0];
  const note = async () => (find(await knowledgePage({}, who), (e) => e.type === FollowProgress)?.props ?? null) as P | null;
  let refreshes = 0, asked = 0, answer: ((res: Response) => Response) | undefined;
  const m = await mount(FollowProgress, (await note())!, { ...router, refresh: () => { refreshes++; } } as AppRouterInstance);
  globalThis.fetch = (async (url: string) => {
    asked++;
    const { value } = await actAs(who, () => GET(new NextRequest(`http://localhost:3000${url}`)));
    return answer ? answer(value!) : value!;
  }) as typeof fetch;
  let open = true;
  const settle = async () => {
    const before = refreshes;
    await act(async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 5)); });
    if (refreshes > before) { const next = await note(); open = !!next; await m.show(next); }
  };
  return {
    close: m.close, document: m.document, says: () => words(m.drawn()), counts: () => ({ asked, refreshes, open }), answers: (f: typeof answer) => { answer = f; },
    async tick(ms = 3_000) { mock.timers.tick(ms); await settle(); },
    async back() { m.document.hidden = false; m.document.dispatchEvent(new Event("visibilitychange")); await settle(); },
  };
}

test("the page follows the files to the end by itself, and then stops asking", async () => {
  const f = await add({ status: "uploaded" });
  const w = await watching();
  await w.tick();
  assert.deepEqual(w.counts(), { asked: 1, refreshes: 0, open: true }, "nothing moved, so the page is not loaded again");
  await db.update(knowledgeFiles).set({ status: "extracting" }).where(eq(knowledgeFiles.id, f.id));
  await w.tick();
  assert.deepEqual(w.counts(), { asked: 2, refreshes: 1, open: true });
  await db.update(knowledgeFiles).set({ status: "ready", cardsExtracted: 3 }).where(eq(knowledgeFiles.id, f.id));
  await w.tick();
  assert.deepEqual(w.counts(), { asked: 3, refreshes: 2, open: false });
  for (let i = 0; i < 5; i++) await w.tick();
  assert.deepEqual(w.counts(), { asked: 3, refreshes: 2, open: false });
  await w.close();
});

test("a tab in the background asks nothing, and catches up when it is looked at again", async () => {
  const f = await add({ status: "extracting" });
  const w = await watching();
  w.document.hidden = true;
  await db.update(knowledgeFiles).set({ status: "ready", cardsExtracted: 3 }).where(eq(knowledgeFiles.id, f.id));
  for (let i = 0; i < 3; i++) await w.tick();
  assert.equal(w.counts().asked, 0);
  await w.back();
  assert.deepEqual(w.counts(), { asked: 1, refreshes: 1, open: false });
  await w.close();
});

test("an extraction that was cut off ends the asking as well", async () => {
  await add({ status: "extracting" });
  const w = await watching();
  await db.update(knowledgeFiles).set({ updatedAt: new Date(Date.now() - 10 * MINUTE) });
  await w.tick();
  assert.deepEqual(w.counts(), { asked: 1, refreshes: 1, open: false });
  await w.close();
});

test("a lost connection is tried again; someone who may no longer look is told, and nothing more is asked", async () => {
  await add({ status: "extracting" });
  const w = await watching();
  w.answers(() => { throw new TypeError("Failed to fetch"); });
  await w.tick();
  await w.tick();
  assert.equal(w.counts().asked, 2);
  assert.match(w.says(), WORKING);
  w.answers(() => new Response(null, { status: 401 }));
  await w.tick();
  for (let i = 0; i < 3; i++) await w.tick();
  assert.deepEqual(w.counts(), { asked: 3, refreshes: 0, open: true });
  assert.match(w.says(), /Refresh/);
  await w.close();
});

test("only a member reads how a space's files are doing", async () => {
  const { GET } = await import("../app/api/knowledge/route");
  const ask = async (who: string) => (await actAs(who, () => GET(new NextRequest("http://localhost:3000/api/knowledge?space=org")))).value!.status;
  assert.deepEqual([await ask("a"), await ask("x"), await ask("nobody")], [200, 403, 401]);
});
