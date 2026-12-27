// Making a PDF ends in time, whatever does not answer: the font service, or the browser itself. A stand-in plays the browser,
// so this runs without one; `npm run verify:fit` prints with a real one, also with fonts that never come.
import test, { afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { renderPdf } from "./pdf";

const FONTS = "https://fonts.googleapis.com/css2?family=X:wght@400&family=Noto+Serif+SC:wght@700;900&family=Noto+Sans+SC:wght@500&display=swap";
const never = () => new Promise<never>(() => {});
const after = (ms: number, name: string) => new Promise<never>((_, no) => { setTimeout(() => no(Object.assign(new Error(name), { name })), ms); });

type Route = { request: () => { url: () => string; resourceType: () => string }; continue: () => Promise<void>; abort: () => Promise<void>; fulfill: (o: object) => Promise<void>; fetch: (o: { url?: string; timeout?: number }) => Promise<unknown> };
/** What the browser and the font service do; each test changes what it is about. */
let does: { launch: () => Promise<void>; print: () => Promise<Uint8Array>; close: () => Promise<void>; fonts: "silent" | "answer" | "too big" };
let closed = 0;
let got: string[] = [];
let asked: string[] = [];

function browser() {
  let handler: (r: Route) => Promise<void>;
  const loading: Promise<void>[] = [];
  /** A request of the page: over once it was given an answer or refused. */
  const ask = (url: string) => loading.push(new Promise<void>((over) => {
    const end = (how: string) => async () => { got.push(how); over(); };
    void handler({
      request: () => ({ url: () => url, resourceType: () => "stylesheet" }), abort: end("refused"), fulfill: end("answered"),
      continue: does.fonts === "silent" ? async () => {} : end("answered"),
      fetch: ({ url: to = url, timeout }) => { asked.push(to); return does.fonts !== "silent" ? Promise.resolve({ ok: () => true, body: async () => ({ length: 10 * 1024 * 1024 + (does.fonts === "too big" ? 1 : 0) }) }) : timeout ? after(timeout, "TimeoutError") : never(); },
    });
  }));
  const page = {
    routeWebSocket: async () => {}, emulateMedia: async () => {},
    route: async (_: string, h: typeof handler) => { handler = h; },
    setContent: async (_: string, { timeout }: { timeout: number }) => { ask(FONTS); await Promise.race([Promise.all(loading), after(Math.min(timeout, 300), "TimeoutError")]); },
    evaluate: async (f: unknown) => { if (String(f).includes("fonts.ready")) await Promise.all(loading); return String(f).includes("printed") ? [2] : undefined; },
    pdf: () => does.print(),
  };
  return { newPage: async () => page, close: async () => { closed++; await does.close(); } };
}

const PDF = new TextEncoder().encode("%PDF");
let path: string | undefined;
beforeEach(() => {
  path = process.env.CHROMIUM_PATH;
  process.env.CHROMIUM_PATH = "/a/browser";
  delete process.env.VERCEL;
  does = { launch: async () => {}, print: async () => PDF, close: async () => {}, fonts: "answer" };
  closed = 0;
  got = [];
  asked = [];
  mock.method(chromium, "launch", async () => { await does.launch(); return browser(); });
});
afterEach(() => { mock.restoreAll(); if (path === undefined) delete process.env.CHROMIUM_PATH; else process.env.CHROMIUM_PATH = path; });

/** renderPdf with `ms` in all and 100 ms for fonts; fails when it takes much longer than it may. */
const render = (ms: number) => Promise.race([renderPdf("<head></head>", async () => null, AbortSignal.timeout(ms), { fonts: 100, close: 100 }), after(ms + 1500, "still waiting")]);

test("fonts that come are used, and the browser is closed", async () => {
  assert.deepEqual(await render(2000), { pdf: PDF, continued: [2] });
  assert.deepEqual([got, closed], [["answered"], 1]);
});

test("a font service that never answers: the PDF is made with the fonts there are", async () => {
  does.fonts = "silent";
  assert.deepEqual((await render(2000)).pdf, PDF);
  assert.deepEqual([got, closed], [["refused"], 1]);
});

test("a font that is too big is done without", async () => {
  does.fonts = "too big";
  assert.deepEqual((await render(2000)).pdf, PDF);
  assert.deepEqual([got, closed], [["refused"], 1]);
});

test("Chinese fonts are not asked of the font service: one of the same name whose file does not come would hide ours", async () => {
  await render(2000);
  assert.deepEqual(asked, ["https://fonts.googleapis.com/css2?family=X:wght@400&display=swap"]);
});

test("a browser that never prints is closed, and the export fails in time", async () => {
  does.print = never;
  await assert.rejects(render(300), { name: "TimeoutError" });
  assert.equal(closed, 1);
});

test("a browser that starts too late is closed as soon as it is there", async () => {
  let start = () => {};
  does.launch = () => new Promise((r) => { start = r; });
  await assert.rejects(render(200), { name: "TimeoutError" });
  assert.equal(closed, 0);
  start();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(closed, 1);
});

test("a browser that does not close holds up neither the PDF nor its failure", async () => {
  does.close = never;
  assert.deepEqual((await render(2000)).pdf, PDF);
  does.print = never;
  await assert.rejects(render(200), { name: "TimeoutError" });
});

test("a browser that cannot start is told as that", async () => {
  does.launch = async () => { throw new Error("no browser"); };
  await assert.rejects(render(2000), /no browser/);
});
