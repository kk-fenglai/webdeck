// The cross beside a file, in the composer and under 素材, as the studio runs it: the real useSources in React and the
// real route, with a person who answers the question. No browser: the component draws nothing, so React needs only a
// container that can be listened to. What the buttons look like, and the browser's own dialog, are not covered here.
import "./extract/test-reader";
import { ask, project, routes, who } from "./test-turns";
import { BEGIN, COMMIT } from "./db/relay";
import { relay } from "./db/test-db";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { AttachmentChips, sourceList, useSources, type Sources } from "@/components/studio/sources";
import { useInternalColumns } from "@/components/studio/internal-columns";
import { db } from "./db";
import { blobs, deckSources, knowledgeFiles } from "./db/schema";
import { msg } from "./i18n/errors";

const DELETED = /deleted for good/, KEPT = /itself is not deleted/;
/** The questions the person was asked, and what they do about each: the answer, after anything that happens meanwhile. */
let asked: string[] = [];
let answers: (() => boolean)[] = [];
/** Ends the upload in progress. */
let arrive = () => {};
let deletions = 0;

type Client = typeof import("react-dom/client");
let client: Client;
before(async () => { client = await import("react-dom/client"); });
beforeEach(() => { asked = []; answers = []; deletions = 0; });

const file = async (name: string, more: Partial<typeof knowledgeFiles.$inferInsert> = {}) =>
  (await db.insert(knowledgeFiles).values({ orgId: who().org.id, name, kind: "csv", purpose: "report", uploadedBy: who().user.id, ...more }).returning())[0].id;
const attached = async (id: string) => (await db.select().from(deckSources).where(eq(deckSources.deckId, id))).map((r) => r.fileId);
const stays = async (id: string) => (await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.id, id))).length === 1;

/** A project open in the studio, and its files as the studio has them now. */
async function open(kind: "slides" | "page", files: Record<string, string>) {
  const id = await project(kind, ...Object.keys(files));
  // only now: with a window from the start, the test database takes this process for a browser
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: { HTMLIFrameElement: class {}, confirm: (question: string) => { asked.push(question); return answers.shift()!(); } } });
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (url === "/api/uploads") {
      const { name } = JSON.parse(init.body as string) as { name: string }, content = name.startsWith("空白") ? " " : "a,b\n1,2\n";
      const key = `${who().org.id}/${crypto.randomUUID()}/${name}`;
      await db.insert(blobs).values({ key, data: Buffer.from(content).toString("base64"), size: content.length });
      return Response.json({ key, url: name.startsWith("lost") ? "lost" : "put", method: "PUT", headers: {} });
    }
    if (url === "put" || url === "lost") {
      await new Promise<void>((r) => { arrive = r; });
      return new Response(null, { status: url === "put" ? 200 : 500 });
    }
    if (init.method === "DELETE") deletions++;
    const { status, text } = await ask(init.method === "DELETE" ? routes().remove : routes().attach, id, JSON.parse(init.body as string));
    return new Response(text, { status });
  }) as typeof fetch;
  const none = {};
  let now!: Sources, internal!: ReturnType<typeof useInternalColumns>;
  function Studio() {
    internal = useInternalColumns(id, none);
    now = useSources({ deckId: id, space: "s", initial: files, internal });
    return null;
  }
  const listened = { nodeType: 9, nodeName: "#document", addEventListener() {}, removeEventListener() {} };
  const root = client.createRoot({ nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: listened, addEventListener() {}, removeEventListener() {} } as unknown as Element);
  await act(async () => root.render(createElement(Studio)));
  const screen = () => renderToStaticMarkup(createElement("div", null, createElement(AttachmentChips, { sources: now, writing: false, of: kind }), sourceList({ sources: now, canEdit: true, writing: false, of: kind })));
  return { id, now: () => now, internal: () => internal, does: (what: () => unknown) => act(async () => { await what(); }), screen };
}
/** A file added to the composer: still on its way until `arrive`. */
async function uploading(s: Awaited<ReturnType<typeof open>>, name: string) {
  let done!: Promise<void>;
  await s.does(async () => { done = s.now().upload([new File(["x"], name)]); const before = arrive; while (arrive === before) await new Promise((r) => setTimeout(r, 5)); });
  return { arrives: () => s.does(async () => { arrive(); await done; }) };
}
async function uploaded(s: Awaited<ReturnType<typeof open>>, name: string) {
  await (await uploading(s, name)).arrives();
  return s.now().attachments.at(-1)!;
}

for (const kind of ["slides", "page"] as const) {
  test(`${kind}, 素材: cancelling changes nothing; agreeing deletes the file and says so`, async () => {
    const f = await file("报价.csv"), s = await open(kind, { [f]: "报价.csv" }), before = s.screen();
    answers = [() => false, () => true];
    await s.does(() => s.now().remove(f));
    assert.deepEqual([s.screen(), await attached(s.id), await stays(f)], [before, [f], true]);
    await s.does(() => s.now().remove(f));
    assert.deepEqual([s.now().files, await attached(s.id), await stays(f)], [{}, [], false]);
    assert.equal(asked.length, 2);
    for (const q of asked) { assert.match(q, DELETED); assert.doesNotMatch(q, KEPT); }
    assert.match(s.screen(), DELETED);
  });

  test(`${kind}, composer: cancelling changes nothing; agreeing deletes the file and says so, also one that could not be read`, async () => {
    const s = await open(kind, {});
    for (const [name, status] of [["价格.csv", "ready"], ["空白.txt", "failed"]] as const) {
      const chip = await uploaded(s, name), before = s.screen();
      assert.deepEqual([chip.status, await stays(chip.id!)], [status, true]);
      answers = [() => false, () => true];
      await s.does(() => s.now().cross(chip));
      assert.deepEqual([s.screen(), await attached(s.id), s.now().uploading], [before, [chip.id], false]);
      await s.does(() => s.now().cross(chip));
      assert.deepEqual([s.now().attachments, await attached(s.id), await stays(chip.id!)], [[], [], false]);
      assert.match(s.screen(), DELETED);
      await s.does(() => s.now().dismiss());
    }
    assert.equal(asked.length, 4);
    for (const q of asked) assert.match(q, DELETED);
  });

  test(`${kind}: a file that is kept is never said to be deleted, before or after`, async () => {
    const known = await file("目录.csv", { purpose: "knowledge" }), shared = await file("共用.csv");
    await project("page", shared);
    const s = await open(kind, { [known]: "目录.csv", [shared]: "共用.csv" });
    for (const f of [known, shared]) {
      answers = [() => true];
      await s.does(() => s.now().remove(f));
      assert.equal(await stays(f), true);
      assert.doesNotMatch(s.screen(), DELETED);
    }
    assert.deepEqual([asked.length, await attached(s.id)], [2, []]);
    for (const q of asked) { assert.match(q, KEPT); assert.doesNotMatch(q, DELETED); }
  });
}

test("an upload in progress: the question comes with the click, and cancelling lets it go on", async () => {
  const s = await open("slides", {}), upload = await uploading(s, "价格.csv"), before = s.screen();
  answers = [() => false];
  await s.does(() => s.now().cross(s.now().attachments[0]));
  assert.deepEqual([asked.length, s.screen(), deletions], [1, before, 0]);
  await upload.arrives();
  assert.deepEqual([asked.length, deletions, s.now().attachments[0].status, (await attached(s.id)).length], [1, 0, "ready", 1]);
});

test("an upload in progress: agreeing removes and deletes it once it is there, without a second question", async () => {
  const s = await open("page", {}), upload = await uploading(s, "价格.csv");
  answers = [() => true];
  await s.does(() => s.now().cross(s.now().attachments[0]));
  assert.match(asked[0], DELETED);
  assert.equal(s.now().uploading, true, "nothing can be sent until it is gone");
  await upload.arrives();
  assert.deepEqual([asked.length, s.now().attachments, s.now().files, await attached(s.id)], [1, [], {}, []]);
  assert.match(s.screen(), DELETED);
});

test("a file that never arrived is taken away without a question or a word about deleting", async () => {
  const s = await open("slides", {}), chip = await uploaded(s, "lost.csv");
  assert.deepEqual([chip.status, chip.id], ["failed", undefined]);
  await s.does(() => s.now().cross(chip));
  assert.deepEqual([asked.length, deletions, s.now().attachments], [0, 0, []]);
  assert.doesNotMatch(s.screen(), DELETED);
});

test("it changes between the question and the answer: they are asked again, told so, and cancelling then still changes nothing", async () => {
  const f = await file("共用.csv"), other = await project("page", f), s = await open("slides", { [f]: "共用.csv" }), before = s.screen();
  answers = [() => true, () => false];
  const real = globalThis.fetch;
  let sent = 0;
  // the other project lets go of it after the person was asked, before their answer arrives
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (init.method === "DELETE" && ++sent === 2) await db.delete(deckSources).where(eq(deckSources.deckId, other));
    return real(url, init);
  }) as typeof fetch;
  await s.does(() => s.now().remove(f));
  assert.equal(asked.length, 2);
  assert.match(asked[0], KEPT);
  assert.match(asked[1], /^Not removed yet[^]*deleted for good/);
  assert.deepEqual([s.screen(), await attached(s.id), await stays(f)], [before, [f], true]);
});

for (const kind of ["slides", "page"] as const) test(`${kind}: removed and the answer lost, it is not said to be still there; certainly not removed, it is; and removing it again ends well`, async () => {
  const f = await file("报价.csv"), s = await open(kind, { [f]: "报价.csv" });
  mock.method(console, "error", () => {});
  const press = async () => { answers = [() => true]; await s.does(() => s.now().remove(f)); };
  // the first request only asks what would become of the file
  let sent = 0;
  const second = (on: RegExp) => { sent = 0; relay.meanwhile = { on: BEGIN, run: async () => { if (++sent === 2) relay.fault = { how: "cut", on }; } }; };
  const NOT = /was not removed, and the AI can still read it/, UNSURE = /can(?:'|&#x27;)t tell whether this was done/;
  second(/delete from "deck_sources"/);
  await press();
  relay.fault = relay.meanwhile = null;
  assert.match(s.screen(), NOT);
  assert.deepEqual([await attached(s.id), await stays(f)], [[f], true]);
  second(COMMIT);
  await press();
  relay.fault = relay.meanwhile = null;
  assert.match(s.screen(), UNSURE);
  assert.doesNotMatch(s.screen(), NOT);
  assert.deepEqual([await attached(s.id), await stays(f)], [[], false]);
  await press();
  assert.match(s.screen(), /AI/);
  assert.doesNotMatch(s.screen(), UNSURE);
  assert.ok(!(f in s.now().files));
  mock.restoreAll();
});

test("a removal, a choice about internal columns or an upload that no answer came to, or that the host broke off, is not said to have failed", async () => {
  const f = await file("报价.csv"), s = await open("slides", { [f]: "报价.csv" }), route = globalThis.fetch;
  for (const reply of [async () => { throw new TypeError("Failed to fetch"); }, async () => new Response("An error occurred", { status: 504 })]) {
    globalThis.fetch = reply as unknown as typeof fetch;
    await s.does(() => s.now().remove(f));
    assert.match(s.screen(), /can(?:'|&#x27;)t tell whether this was done/);
    await s.does(() => s.internal().choose([f], true));
    assert.deepEqual(s.internal().error, msg("step.unknown"));
  }
  globalThis.fetch = (async () => Response.json({ error: msg("source.choice") }, { status: 409 })) as typeof fetch;
  await s.does(() => s.internal().choose([f], true));
  assert.deepEqual(s.internal().error, msg("source.choice"), "the server says that it did not keep it");
  globalThis.fetch = (async (url: string, init: RequestInit) => { if (url.endsWith("/files")) throw new TypeError("Failed to fetch"); return route(url, init); }) as typeof fetch;
  assert.deepEqual((await uploaded(s, "a.csv")).error, msg("step.unknown"));
});
