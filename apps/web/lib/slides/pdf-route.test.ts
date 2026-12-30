// What a person reads when the PDF export gives no PDF: that it took too long only when its time was up, and else that
// something went wrong. Through the route and the studio's own reading of its answer; a stand-in plays the browser.
import { project, who } from "../test-turns";
import { actAs } from "../test-session";
import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { chromium } from "playwright-core";
import { db } from "../db";
import { decks } from "../db/schema";
import { sentence } from "../i18n/errors";
import { pdfRefusal } from "./pdf-client";

const LIMIT_MS = 300;
const SLOW = {
  zh: "导出 PDF 花的时间太长，已经停下，幻灯片没有变。页数很多或图片很大时会这样。请再试一次，或者先用「下载」拿到网页文件",
  en: "Making the PDF took too long and was stopped. Your slides are unchanged. This can happen with many slides or large pictures. Please try again, or choose Download to get them as a web page file",
};
const FAILED = {
  zh: "PDF 没有导出来，是 Allpage 这边出了问题，幻灯片没有变。请再试一次；急用的话，先用「下载」拿到网页文件。如果一直这样，请联系网站管理员",
  en: "The PDF could not be made because of a problem in Allpage. Your slides are unchanged. Please try again, or choose Download to get them as a web page file for now. If it keeps happening, contact the site's administrator",
};
const never = () => new Promise<never>(() => {});
const crash = async () => { throw new Error("the browser crashed"); };

const path = process.env.CHROMIUM_PATH;
afterEach(() => { mock.restoreAll(); if (path === undefined) delete process.env.CHROMIUM_PATH; else process.env.CHROMIUM_PATH = path; });

for (const [what, launch, status, words] of [
  ["its time was up", async () => ({ newPage: never, close: async () => {} }), 504, SLOW],
  ["the browser did not start", crash, 500, FAILED],
  ["the browser crashed in time and closed only after it", async () => ({ newPage: crash, close: () => new Promise<void>((r) => { setTimeout(r, LIMIT_MS + 200); }) }), 500, FAILED],
] as const) test(`no PDF because ${what}: the person reads that`, async () => {
  process.env.CHROMIUM_PATH = "/a/browser";
  delete process.env.VERCEL;
  const id = await project("slides");
  await db.update(decks).set({ markdown: "# A" }).where(eq(decks.id, id));
  const { GET } = await import("../../app/api/decks/[id]/pdf/route");
  const real = AbortSignal.timeout.bind(AbortSignal);
  mock.method(AbortSignal, "timeout", (ms: number) => real(Math.min(ms, LIMIT_MS)));
  mock.method(console, "error", () => {});
  mock.method(chromium, "launch", launch as never);
  const { value: res } = await actAs(who().user.id, () => GET(new NextRequest(`http://localhost:3000/api/decks/${id}/pdf`), { params: Promise.resolve({ id }) }));
  assert.equal(res!.status, status);
  const said = (await pdfRefusal(res!))!;
  assert.deepEqual({ zh: sentence("zh", said), en: sentence("en", said) }, words);
});

test("in slides that are exported, only Allpage's own scripts run", async () => {
  process.env.CHROMIUM_PATH = "/a/browser";
  delete process.env.VERCEL;
  const id = await project("slides");
  await db.update(decks).set({ markdown: "# A\n\n<script>written()</script>" }).where(eq(decks.id, id));
  const { GET } = await import("../../app/api/decks/[id]/pdf/route");
  let printed = "";
  const page = { routeWebSocket: async () => {}, route: async () => {}, emulateMedia: async () => {}, evaluate: async () => [], setContent: async (html: string) => { printed = html; }, pdf: async () => new TextEncoder().encode("%PDF") };
  mock.method(chromium, "launch", (async () => ({ newPage: async () => page, close: async () => {} })) as never);
  const { value: res } = await actAs(who().user.id, () => GET(new NextRequest(`http://localhost:3000/api/decks/${id}/pdf`), { params: Promise.resolve({ id }) }));
  assert.equal(res!.status, 200);
  const nonce = printed.match(/<head><meta http-equiv="Content-Security-Policy" content="[^"]*script-src 'nonce-(\w+)'">/)?.[1];
  assert.ok(nonce, "the slides carry no policy");
  assert.ok(printed.includes(`<script nonce="${nonce}">`), "Allpage's own script may not run");
  assert.ok(printed.includes("<script>written()</script>"), "what a person wrote carries the nonce, or is gone");
});
