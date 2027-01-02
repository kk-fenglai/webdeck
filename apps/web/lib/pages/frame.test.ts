import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { frameWrapper, pageCsp, pageDocument, pageHeaders, wrapperCsp } from "./frame";

const url = (id: string) => `https://app.test/img/${id}?sig=1`;
/** Stored images: every id gets a URL; ids starting with "a" were drawn by the image model. */
const image = (id: string) => ({ url: url(id), ai: id.startsWith("a") });
const doc = (src: string, badges = false) => pageDocument(src, image, { badges });

/** The one after the script about phones. */
const lastScript = (html: string) => html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));

test("pageCsp is the exact header policy and sandboxes without allow-same-origin", () => {
  const csp = pageCsp("https://app.test");
  assert.equal(
    csp,
    "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https://app.test data: blob:; media-src https://app.test; connect-src 'none'; form-action 'none'; base-uri 'none'",
  );
  assert.ok(csp.startsWith("sandbox allow-scripts"));
  assert.doesNotMatch(csp, /allow-same-origin/);
});

test("pageHeaders carries the CSP and the hardening headers", () => {
  assert.deepEqual(pageHeaders("https://app.test"), {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": pageCsp("https://app.test"),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex",
  });
});

test("pageDocument leaves page scripts and meta tags alone: the CSP header is the boundary", () => {
  const head = `<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=https://evil.test"><script src="https://x.test/a.js"></script><script>var a=1;</script></head>`;
  const out = doc(`${head}<body><p>x</p></body></html>`);
  assert.ok(out.startsWith(head));
  assert.doesNotMatch(out, /Content-Security-Policy/);
});

test("stored images get src from imageUrl and the id is escaped", () => {
  const out = doc(`<img data-wd-img="abc" alt="x"><img data-wd-img="a&quot;b" src="old.png"><img src="keep.png"><img data-wd-img="c" />`);
  assert.match(out, /<img data-wd-img="abc" alt="x" src="https:\/\/app\.test\/img\/abc\?sig=1">/);
  assert.match(out, /src="https:\/\/app\.test\/img\/a&quot;b\?sig=1"/);
  assert.doesNotMatch(out, /old\.png/);
  assert.match(out, /<img src="keep\.png">/);
  assert.match(out, /<img data-wd-img="c" src="https:\/\/app\.test\/img\/c\?sig=1">/);
});

test("imageUrl output cannot break out of the src attribute", () => {
  const out = pageDocument(`<img data-wd-img="a">`, () => ({ url: `x" onerror="alert(1)`, ai: false }), { badges: false });
  assert.doesNotMatch(out, /" onerror=/);
});

test("scroll reporter goes before the last </body>, or at the end without one", () => {
  const out = doc(`<body><p>x</p></body></html>`);
  const i = out.indexOf("wd:scroll");
  assert.ok(i > out.indexOf("<p>x</p>") && i < out.lastIndexOf("</body>"));
  assert.ok(out.endsWith("</body></html>"));
  const bare = doc(`<p>x</p>`);
  assert.ok(bare.startsWith("<p>x</p><style>"));
  assert.ok(bare.endsWith("</script>"));
  assert.match(bare, /wd:scroll/);
});

test("badges wrap the images stored as AI images, whatever attributes the page carries, and only when enabled", () => {
  const src = `<img data-wd-img="a" alt=""><img data-wd-img="b" data-wd-ai alt="">`;
  const on = doc(src, true);
  assert.match(on, /<span data-wd-badge style="position:relative;display:inline-block"><img data-wd-img="a"[^>]*><\/span><img data-wd-img="b"/);
  assert.equal((on.match(/<span data-wd-badge/g) ?? []).length, 1, "the page's own data-wd-ai attribute decides nothing");
  assert.match(on, /<style>span\[data-wd-badge\]::after\{content:"AI 生成"/);
  assert.match(pageDocument(src, image, { badges: true, lang: "en" }), /content:"AI generated"/);
  const off = doc(src, false);
  assert.doesNotMatch(off, /data-wd-badge|AI 生成/);
});

test("frameWrapper loads the page by escaped src in a sandbox without allow-same-origin", () => {
  const out = frameWrapper({ title: "T <x>", lang: "zh", src: `https://app.test/doc?t=a"b&c=1` });
  const sb = /sandbox="([^"]*)"/.exec(out)![1];
  assert.equal(sb, "allow-scripts allow-popups allow-popups-to-escape-sandbox");
  assert.doesNotMatch(out, /allow-same-origin|srcdoc/);
  assert.match(out, /<iframe id="wd-frame" [^>]*src="https:\/\/app\.test\/doc\?t=a&quot;b&amp;c=1"/);
  assert.match(out, /<title>T &lt;x&gt;<\/title>/);
  assert.match(out, /<html lang="zh">/);
  assert.match(out, /style="position:fixed;inset:0;width:100%;height:100%;border:0"/);
  assert.match(out, /<body style="margin:0;overflow:hidden">/);
});

test("frameWrapper checks message source, dispatches scroll only, includes head", () => {
  const out = frameWrapper({ title: "t", lang: "en", src: "https://app.test/doc", head: `<script id="trk"></script>` });
  assert.match(out, /e\.source!==[a-z]+\.contentWindow/);
  assert.match(out, /wd:scroll/);
  assert.match(out, /isFinite/);
  assert.match(out, /d\.p<0\|\|d\.p>100/);
  assert.match(out, /new CustomEvent\("webdeck:scroll",\{detail:\{p:d\.p\}\}\)/);
  assert.doesNotMatch(out, /webdeck:slidechange/, "the tracker reports the first enter itself");
  assert.match(out, /<script id="trk"><\/script><\/head>/);
});

test("long hostile inputs finish quickly", () => {
  const inputs = [
    "<!--a-->".repeat(5000) + "<p>",
    "<img data-wd-img=\"a\" ".repeat(5000),
    `<img data-wd-img="a"${" ".repeat(50000)}x>`,
    `<img data-wd-img="a" data-wd-ai${"\t".repeat(50000)}/x>`,
  ];
  for (const src of inputs) {
    for (const badges of [false, true]) {
      const t = Date.now();
      doc(src, badges);
      assert.ok(Date.now() - t < 200, `slow on ${JSON.stringify(src.slice(0, 24))}: ${Date.now() - t}ms`);
    }
  }
});

test("a stored image imageUrl declines keeps no src at all", () => {
  const out = pageDocument(`<img data-wd-img="x" src="https://evil.test/a.png" alt="a">`, () => null, { badges: true });
  assert.match(out, /<img data-wd-img="x" alt="a">/);
  assert.doesNotMatch(out, /evil\.test|src=|<span/);
});

test("wrapperCsp lets the wrapper frame only the app origin and run its own inline scripts", () => {
  const csp = wrapperCsp("https://app.test");
  const dir = (name: string) => csp.split("; ").find((d) => d.startsWith(name + " "));
  assert.equal(dir("frame-src"), "frame-src https://app.test");
  assert.equal(dir("default-src"), "default-src 'none'");
  assert.equal(dir("script-src"), "script-src 'unsafe-inline'");
  assert.equal(dir("connect-src"), "connect-src 'self'");
  assert.equal(dir("base-uri"), "base-uri 'none'");
});

test("the reporter goes before a </BODY> even after a dotted capital I", () => {
  const out = doc(`<p>${"İ".repeat(10)}</p></BODY></HTML>`);
  assert.ok(out.endsWith("</script></BODY></HTML>"), out.slice(-40));
});

/** Runs the scripts pageDocument injects against a stub document at `href`, and returns its click handler. */
function clickHandler(href: string) {
  const out = doc(`<body></body>`);
  const script = /<script>([\s\S]*?)<\/script>/.exec(out)![1];
  let click: ((e: unknown) => void) | undefined;
  const document = { addEventListener: (type: string, fn: (e: unknown) => void, capture: unknown) => { if (type === "click") { assert.equal(capture, true); click = fn; } } };
  vm.runInNewContext(script, { document, location: { href }, URL, addEventListener() {}, parent: { postMessage() {} } });
  assert.ok(click, "a click handler is installed");
  return click!;
}

function anchor(hrefAttr: string) {
  const attrs: Record<string, string> = { href: hrefAttr };
  const a = { getAttribute: (n: string) => attrs[n] ?? null, setAttribute: (n: string, v: string) => { attrs[n] = v; }, closest: (sel: string) => (sel === "a[href]" ? a : null) };
  return { a, attrs };
}

test("links that leave the page open in a new tab; same-page # links stay", () => {
  const click = clickHandler("https://app.test/api/pages/doc/tok");
  for (const href of ["https://example.com/x", "/elsewhere", "other.html#top", "mailto:a@b.c"]) {
    const { a, attrs } = anchor(href);
    click({ target: a });
    assert.equal(attrs.target, "_blank", href);
    assert.equal(attrs.rel, "noopener", href);
  }
  for (const href of ["#pricing", "#", "javascript:void(0)"]) {
    const { a, attrs } = anchor(href);
    click({ target: a });
    assert.equal(attrs.target, undefined, href);
  }
  click({ target: { closest: () => null } });
});

test("the questions script is added only to a page that asks questions, after the reporter", () => {
  assert.doesNotMatch(doc(`<body><p>x</p></body>`), /wd:answers/);
  const out = doc(`<body><fieldset DATA-WD-QUESTION="q"></fieldset></body>`);
  assert.ok(out.indexOf("wd:scroll") < out.indexOf("wd:answers"));
  assert.ok(out.endsWith("</script></body>"));
});

/** Runs the wrapper's script with a stub frame and fetch; returns a way to post from a window and what came back. */
function wrapper(answersUrl: string | undefined, respond: () => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>) {
  const out = frameWrapper({ title: "t", lang: "en", src: "https://app.test/doc", answersUrl });
  const script = lastScript(out);
  const replies: unknown[] = [];
  const fetches: { url: string; init: { method: string; headers: Record<string, string>; body: string; credentials: string } }[] = [];
  const frame = { contentWindow: { postMessage: (m: unknown, target: string) => { assert.equal(target, "*"); replies.push(JSON.parse(JSON.stringify(m))); } } };
  let onMessage: (e: unknown) => void = () => {};
  vm.runInNewContext(script, {
    document: { getElementById: (id: string) => (id === "wd-frame" ? frame : null) },
    addEventListener: (t: string, fn: (e: unknown) => void) => { if (t === "message") onMessage = fn; },
    fetch: (url: string, init: (typeof fetches)[number]["init"]) => { fetches.push({ url, init }); return respond(); },
    JSON, Object, Array, isFinite,
  });
  const send = async (data: unknown, source: unknown = frame.contentWindow) => { onMessage({ source, data }); await new Promise((r) => setTimeout(r, 0)); };
  return { replies, fetches, send };
}

const answers = { type: "wd:answers", id: 7, name: "Ann", answers: { q: ["a"] } };
const res = (status: number, body: unknown = {}) => async () => ({ ok: status < 300, status, json: async () => body });

test("the wrapper posts the frame's answers to its answers URL and reports success", async () => {
  const w = wrapper("/p/abc/answers", res(200));
  await w.send(answers);
  assert.equal(w.fetches.length, 1);
  assert.equal(w.fetches[0].url, "/p/abc/answers");
  assert.deepEqual({ ...w.fetches[0].init, headers: { ...w.fetches[0].init.headers } }, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Ann", answers: { q: ["a"] } }), credentials: "same-origin",
  });
  assert.deepEqual(w.replies, [{ type: "wd:answers:done", id: 7, ok: true }]);
});

test("the wrapper maps the answers route's refusals to what the frame shows", async () => {
  const cases: [() => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>, string][] = [
    [res(400, { error: "invalid" }), "invalid"], [res(401), "closed"], [res(403), "closed"], [res(404), "closed"], [res(410), "closed"],
    [res(429, { error: "rate" }), "rate"], [res(429, { error: "full" }), "full"], [res(500), "network"],
    [() => Promise.reject(new Error("offline")), "network"],
  ];
  for (const [respond, error] of cases) {
    const w = wrapper("/p/abc/answers", respond);
    await w.send(answers);
    assert.deepEqual(w.replies, [{ type: "wd:answers:done", id: 7, ok: false, error }], error);
  }
});

test("the wrapper without an answers URL answers preview and sends nothing", async () => {
  const w = wrapper(undefined, res(200));
  await w.send(answers);
  assert.deepEqual(w.fetches, []);
  assert.deepEqual(w.replies, [{ type: "wd:answers:done", id: 7, ok: false, error: "preview" }]);
});

test("the wrapper ignores other windows and refuses malformed answers", async () => {
  const w = wrapper("/p/abc/answers", res(200));
  await w.send(answers, {});
  assert.deepEqual(w.replies, []);
  for (const bad of [{ ...answers, name: 1 }, { ...answers, name: "x".repeat(201) }, { ...answers, answers: [] }, { ...answers, answers: null }, { ...answers, answers: { q: ["x".repeat(17000)] } }]) {
    await w.send(bad);
  }
  assert.deepEqual(w.fetches, []);
  assert.equal(w.replies.length, 5);
  assert.ok(w.replies.every((r) => (r as { error: string }).error === "invalid"));
});

test("the answers URL cannot close the wrapper's script", () => {
  const out = frameWrapper({ title: "t", lang: "en", src: "https://app.test/doc", answersUrl: `/p/x</script><script>alert(1)//` });
  assert.equal((out.match(/<\/script>/g) ?? []).length, 2, "the script about phones and its own");
});

test("the sheets of paper the page asks for are taken only as whole numbers within limits, and only from the frame", () => {
  const script = lastScript(frameWrapper({ title: "t", lang: "en", src: "https://app.test/doc" }));
  const styles: { textContent: string }[] = [], frame = { contentWindow: { postMessage() {} } };
  let send: (e: unknown) => void = () => {};
  vm.runInNewContext(script, { document: { getElementById: () => frame, createElement: () => ({ textContent: "" }), head: { appendChild: (s: { textContent: string }) => styles.push(s) } }, addEventListener: (_: string, f: typeof send) => { send = f; }, JSON, Array, isFinite });
  const say = (pages: unknown, sheet: unknown, source: unknown = frame.contentWindow, whole: unknown = true) => send({ source, data: { type: "wd:pages", pages, sheet, whole } }), A4 = [792, 1120];
  say(3, A4, {});
  for (const bad of [0, -1, 1.5, 2001, NaN, Infinity, "3", [3], null, undefined]) say(bad, A4);
  for (const bad of [null, "x", [], [792], [...A4, 0], ["792px;}body{color:red}", 1120], [9999, 1120], [792, 0], [792, 1120.5]]) say(3, bad);
  assert.equal(styles.length, 0);
  say(3, A4);
  say(4, [1124, 796]);
  assert.equal(styles.length, 1);
  assert.match(styles[0].textContent, /^@page\{size:1124px 796px;margin:0\}@media print\{.*width:1124px!important;height:3184px!important\}\}$/);
  assert.match(styles[0].textContent, /#wd-unfinished\{display:none\}/);
  // anything but true keeps the line that says so, and room for it
  for (const no of [false, null, 1, "true"]) { say(4, [1124, 796], frame.contentWindow, no); assert.doesNotMatch(styles[0].textContent, /display:none/); assert.match(styles[0].textContent, /padding-top:24px!important.*height:3184px/); }
});

/** A reader's browser: one storage that outlives page loads. `load` opens a page's link in it and returns a way to post from its frame. */
function browser(storage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } | null) {
  return (storeKey: string | undefined) => {
    const script = lastScript(frameWrapper({ title: "t", lang: "en", src: "https://app.test/doc", storeKey }));
    const replies: unknown[] = [], frame = { contentWindow: { postMessage: (m: unknown) => { replies.push(JSON.parse(JSON.stringify(m))); } } };
    let onMessage: (e: unknown) => void = () => {};
    const window = { document: { getElementById: () => frame }, addEventListener: (_: string, f: typeof onMessage) => { onMessage = f; }, JSON, Object, Array, isFinite };
    Object.defineProperty(window, "localStorage", { get() { if (!storage) throw new Error("SecurityError"); return storage; } });
    vm.runInNewContext(script, window);
    return (data: Record<string, unknown>, source: unknown = frame.contentWindow) => { replies.length = 0; onMessage({ source, data: { id: 1, ...data } }); return replies[0]; };
  };
}
function memory(limit = Infinity) {
  const kept = new Map<string, string>();
  return { kept, getItem: (k: string) => kept.get(k) ?? null, removeItem: (k: string) => { kept.delete(k); }, setItem: (k: string, v: string) => { if (v.length > limit) throw new Error("QuotaExceededError"); kept.set(k, v); } };
}
const GET = { type: "wd:store:get" }, set = (value: unknown) => ({ type: "wd:store:set", value });
const kept = (value: string) => ({ type: "wd:store:done", id: 1, ok: true, value });
const refused = (error: string) => ({ type: "wd:store:done", id: 1, ok: false, error });

test("what a page asks to keep is there when its link is opened again, and gone once emptied", () => {
  const open = browser(memory());
  assert.deepEqual(open("a")(GET), kept(""));
  assert.deepEqual(open("a")(set("错题 1")), kept("错题 1"));
  assert.deepEqual(open("a")(GET), kept("错题 1"));
  assert.deepEqual(open("a")(set("")), kept(""));
  assert.deepEqual(open("a")(GET), kept(""));
});

test("a page reaches only what it kept itself, whatever key it names", () => {
  const storage = memory(), open = browser(storage);
  storage.setItem("b", "Allpage's own");
  open("a")(set("mine"));
  assert.deepEqual(open("b")(GET), kept(""));
  assert.deepEqual(open("b")({ ...GET, key: "a", storeKey: "a" }), kept(""));
  open("b")(set(""));
  assert.equal(storage.getItem("b"), "Allpage's own");
  assert.deepEqual(open("a")(GET), kept("mine"));
});

test("the wrapper keeps only text of up to 20000 characters, and only for its own frame", () => {
  const storage = memory(), say = browser(storage)("a");
  for (const bad of [1, null, undefined, {}, ["x"], "x".repeat(20001)]) assert.deepEqual(say(set(bad)), refused("invalid"));
  assert.equal(say(set("x"), {}), undefined);
  assert.equal(say(GET, {}), undefined);
  assert.equal(storage.kept.size, 0);
  assert.deepEqual(say(set("x".repeat(20000))), kept("x".repeat(20000)));
});

test("a browser that keeps nothing, or no more, is reported to the page", () => {
  const blocked = browser(null)("a"), full = browser(memory(3))("a");
  assert.deepEqual(blocked(GET), refused("unavailable"));
  assert.deepEqual(blocked(set("x")), refused("unavailable"));
  assert.deepEqual(full(set("four")), refused("unavailable"));
});

test("the studio preview keeps nothing", () => {
  const storage = memory(), say = browser(storage)(undefined);
  assert.deepEqual(say(GET), refused("preview"));
  assert.deepEqual(say(set("x")), refused("preview"));
  assert.equal(storage.kept.size, 0);
});

test("the store key cannot close the wrapper's script", () => {
  const out = frameWrapper({ title: "t", lang: "en", src: "https://app.test/doc", storeKey: "</script><script>alert(1)//" });
  assert.equal((out.match(/<\/script>/g) ?? []).length, 2);
});

/** Runs the wrapper script with a controllable clock, visibility, pageshow, frame load, ping/pong, and reload spy. */
function lifecycle(opts: { ttlMs?: number; startNow?: number; brokenStorage?: boolean; brokenWindowName?: boolean; realReload?: boolean } = {}) {
  let now = opts.startNow ?? 1_700_000_000_000;
  let hidden = false;
  let reloads = 0;
  let alive = true;
  const session = new Map<string, string>();
  const winObj: Record<string, unknown> = { name: "" };
  const script = lastScript(frameWrapper({ title: "t", lang: "en", src: "https://app.test/doc", ...(opts.ttlMs !== undefined ? { ttlMs: opts.ttlMs } : {}) }));

  let winListeners = new Map<string, ((e?: unknown) => void)[]>();
  let docListeners = new Map<string, ((e?: unknown) => void)[]>();
  let frameListeners = new Map<string, ((e?: unknown) => void)[]>();
  let timers = new Map<number, { due: number; fn: () => void }>();
  let nextTimer = 1;
  let frame: { contentWindow: { postMessage(m: unknown): void }; addEventListener: (type: string, fn: (e?: unknown) => void) => void };

  const on = (map: Map<string, ((e?: unknown) => void)[]>) => (type: string, fn: (e?: unknown) => void) => {
    map.set(type, [...(map.get(type) ?? []), fn]);
  };
  const emit = (map: Map<string, ((e?: unknown) => void)[]>, type: string, e?: unknown) => {
    for (const fn of map.get(type) ?? []) fn(e);
  };

  function boot() {
    winListeners = new Map();
    docListeners = new Map();
    frameListeners = new Map();
    timers = new Map();
    frame = {
      contentWindow: {
        postMessage(m: unknown) {
          const msg = m as { type?: string; id?: number };
          if (alive && msg?.type === "wd:ping") {
            emit(winListeners, "message", { source: frame.contentWindow, data: { type: "wd:pong", id: msg.id } });
          }
        },
      },
      addEventListener: on(frameListeners),
    };
    const storage = opts.brokenStorage
      ? {
          getItem() { throw new Error("SecurityError"); },
          setItem() { throw new Error("SecurityError"); },
        }
      : {
          getItem: (k: string) => session.get(k) ?? null,
          setItem: (k: string, v: string) => { session.set(k, v); },
        };
    const win = opts.brokenWindowName
      ? Object.defineProperty({}, "name", {
          get() { throw new Error("SecurityError"); },
          set() { throw new Error("SecurityError"); },
        })
      : winObj;
    vm.runInNewContext(script, {
      window: win,
      document: {
        get hidden() { return hidden; },
        getElementById: (id: string) => (id === "wd-frame" ? frame : null),
        addEventListener: on(docListeners),
      },
      addEventListener: on(winListeners),
      location: {
        pathname: "/api/decks/d1/preview",
        search: "?v=v1",
        reload: () => {
          reloads++;
          if (opts.realReload) boot();
        },
      },
      sessionStorage: storage,
      Date: { now: () => now },
      setTimeout: (fn: () => void, ms = 0) => {
        const id = nextTimer++;
        timers.set(id, { due: now + Math.max(0, Number(ms) || 0), fn });
        return id;
      },
      clearTimeout: (id: number) => { timers.delete(id); },
      JSON, Object, Array, Number, String, isFinite, Math,
    });
  }

  boot();

  return {
    advance: (ms: number) => {
      const target = now + ms;
      while (true) {
        let earliest: [number, { due: number; fn: () => void }] | undefined;
        for (const entry of timers) {
          if (entry[1].due <= target && (!earliest || entry[1].due < earliest[1].due)) earliest = entry;
        }
        if (!earliest) break;
        timers.delete(earliest[0]);
        now = Math.max(now, earliest[1].due);
        earliest[1].fn();
      }
      now = target;
    },
    setAlive: (v: boolean) => { alive = v; },
    hide: () => { hidden = true; emit(docListeners, "visibilitychange"); },
    show: () => { hidden = false; emit(docListeners, "visibilitychange"); },
    focus: () => { emit(winListeners, "focus"); },
    pageshow: (persisted: boolean) => { emit(winListeners, "pageshow", { persisted }); },
    frameReady: () => { emit(winListeners, "message", { source: frame.contentWindow, data: { type: "wd:ready" } }); },
    frameLoad: () => { emit(frameListeners, "load"); },
    flushTimers: () => {
      for (const [id, t] of [...timers]) {
        timers.delete(id);
        now = Math.max(now, t.due);
        t.fn();
      }
    },
    get reloads() { return reloads; },
    get pendingTimers() { return timers.size; },
  };
}

test("returning after hours keeps a still-alive frame untouched (preserving in-page answers) and reloads only when dead", () => {
  const HOUR = 60 * 60_000;
  const w = lifecycle({ ttlMs: HOUR });
  // Initial normal load
  w.frameReady();
  w.frameLoad();
  w.flushTimers();
  assert.equal(w.reloads, 0);
  // Returning after 2 hours while inner page is still alive (answers wd:ping): must NOT reload
  w.hide();
  w.advance(2 * HOUR);
  w.show();
  w.flushTimers();
  assert.equal(w.reloads, 0);
  // Returning after 3 hours when inner frame died / became 404 Not found (no wd:pong): must reload
  w.setAlive(false);
  w.hide();
  w.advance(HOUR);
  w.show();
  w.flushTimers();
  assert.equal(w.reloads, 1);
});

test("back-forward cache restore (pageshow persisted) keeps an alive frame and reloads a dead one", () => {
  const HOUR = 60 * 60_000;
  const w = lifecycle({ ttlMs: HOUR });
  w.frameReady();
  w.frameLoad();
  // Alive on BFCache restore: no reload
  w.advance(3 * HOUR);
  w.pageshow(true);
  w.flushTimers();
  assert.equal(w.reloads, 0);
  // Dead on BFCache restore: reloads
  w.setAlive(false);
  w.pageshow(true);
  w.flushTimers();
  assert.equal(w.reloads, 1);
});

test("slow initial load is not misjudged as dead when switching tabs before load completes", () => {
  const HOUR = 60 * 60_000;
  const w = lifecycle({ ttlMs: HOUR });
  w.setAlive(false);
  // Slow network: initial frame has not finished loading yet, user switches away and back
  w.hide();
  w.advance(2 * HOUR);
  w.show();
  w.flushTimers();
  assert.equal(w.reloads, 0);
  // Finally loads normally and signals wd:ready shortly after load (slow phone)
  w.frameLoad();
  w.frameReady();
  w.flushTimers();
  assert.equal(w.reloads, 0);
});

test("wrapper reloads when the sandboxed frame loads an expired 404 Not found without signalling wd:ready, and throttles repeated failures", () => {
  const HOUR = 60 * 60_000;
  const w = lifecycle({ ttlMs: HOUR });
  // Normal load: pageDocument signals wd:ready before load completes -> no reload
  w.frameReady();
  w.frameLoad();
  w.advance(600);
  assert.equal(w.reloads, 0);
  // Later (e.g. WebKit subframe eviction or restored stale HTML) the frame loads 404 Not found -> no wd:ready -> reloads once
  w.frameLoad();
  w.advance(600);
  assert.equal(w.reloads, 1);
  // Throttled: an immediate second failure within 15s does not reload immediately
  w.frameLoad();
  w.advance(600);
  assert.equal(w.reloads, 1);
  // After the throttle window passes, the deferred retry fires automatically
  w.advance(15_000);
  assert.equal(w.reloads, 2);
});

test("pageDocument signals wd:ready on execution and answers wd:ping with wd:pong only from parent", () => {
  const out = doc(`<body><p>hi</p></body>`);
  const script = /<script>([\s\S]*?)<\/script>/.exec(out)![1];
  const posted: unknown[] = [];
  let onMessage: (e: unknown) => void = () => {};
  const parent = { postMessage: (m: unknown) => posted.push(JSON.parse(JSON.stringify(m))) };
  vm.runInNewContext(script, {
    document: { addEventListener() {} },
    location: { href: "https://app.test/api/pages/doc/tok" },
    URL,
    addEventListener: (t: string, fn: (e: unknown) => void) => { if (t === "message") onMessage = fn; },
    parent,
  });
  assert.ok(posted.some((m) => (m as { type?: string })?.type === "wd:ready"));
  onMessage({ source: {}, data: { type: "wd:ping", id: 9 } });
  assert.ok(!posted.some((m) => (m as { type?: string })?.type === "wd:pong"));
  onMessage({ source: parent, data: { type: "wd:ping", id: 9 } });
  assert.deepEqual(posted.at(-1), { type: "wd:pong", id: 9 });
});

test("when sessionStorage throws (e.g. sandboxed cover without allow-same-origin), reload count still persists across reloads and stops at the cap", () => {
  const w = lifecycle({ brokenStorage: true, realReload: true });
  for (let i = 0; i < 6; i++) {
    w.frameLoad();
    w.advance(20_000);
  }
  assert.equal(w.reloads, 3, "stops after 3 reloads instead of looping forever");
  assert.equal(w.pendingTimers, 0);

  // If neither sessionStorage nor window.name can persist state, never reload at all
  const unreachable = lifecycle({ brokenStorage: true, brokenWindowName: true, realReload: true });
  unreachable.frameLoad();
  unreachable.advance(20_000);
  assert.equal(unreachable.reloads, 0);
});

test("each load pairs only with its own wd:ready regardless of arrival order, so a later 404 still recovers", () => {
  // Order 1: wd:ready before load, then 404 load
  const a = lifecycle({ ttlMs: 60 * 60_000 });
  a.frameReady();
  a.frameLoad();
  a.advance(1_000);
  assert.equal(a.reloads, 0);
  a.frameLoad();
  a.advance(1_000);
  assert.equal(a.reloads, 1);

  // Order 2: load before wd:ready, then 404 load
  const b = lifecycle({ ttlMs: 60 * 60_000 });
  b.frameLoad();
  b.advance(100);
  b.frameReady();
  b.advance(1_000);
  assert.equal(b.reloads, 0);
  b.frameLoad();
  b.advance(1_000);
  assert.equal(b.reloads, 1, "ready flag must not leak onto the next load");
});

test("recovery blocked by the 15s throttle schedules a deferred retry, caps continuous failures, and resets count after a healthy load", () => {
  const w = lifecycle({ ttlMs: 60 * 60_000, realReload: true });
  // 1st 404 reloads immediately
  w.frameLoad();
  w.advance(600);
  assert.equal(w.reloads, 1);
  // 2nd 404 arrives 2s later (inside 15s throttle): waits instead of giving up
  w.advance(2_000);
  w.frameLoad();
  w.advance(600);
  assert.equal(w.reloads, 1, "throttled inside 15s window");
  // Once the 15s window elapses, the deferred retry fires automatically
  w.advance(13_000);
  assert.equal(w.reloads, 2, "deferred retry reloads after throttle expires");
  // After a healthy recovery (wd:ready), the failure counter resets
  w.frameReady();
  w.frameLoad();
  w.advance(16_000);
  assert.equal(w.reloads, 2);
  // Continuous failures after reset get a fresh budget of 3 reloads and then stop
  for (let i = 0; i < 6; i++) {
    w.frameLoad();
    w.advance(20_000);
  }
  assert.equal(w.reloads, 5, "3 more reloads after counter reset, then stops");
});

test("after hitting the 3-reload cap, returning after cooldown (e.g. 3 hours) grants a fresh recovery budget while cooldown does not auto-reload in the background", () => {
  const HOUR = 60 * 60_000;
  for (const brokenStorage of [false, true]) {
    const label = brokenStorage ? "window.name (cover)" : "sessionStorage (preview)";
    const w = lifecycle({ ttlMs: brokenStorage ? undefined : HOUR, brokenStorage, realReload: true });
    w.setAlive(false);
    // Exhaust the 3-reload budget during a brief outage
    for (let i = 0; i < 4; i++) {
      w.frameLoad();
      w.advance(16_000);
    }
    assert.equal(w.reloads, 3, `${label}: stops at 3 reloads`);
    // 3 hours pass while away: must NOT auto-reload in the background without user returning
    w.hide();
    w.advance(3 * HOUR);
    assert.equal(w.reloads, 3, `${label}: cooldown expiry never triggers background reload`);
    // User returns: gets a fresh recovery reload and succeeds once back online
    w.show();
    w.advance(2_000);
    assert.equal(w.reloads, 4, `${label}: returning after cooldown recovers from Not found`);
    // If failures continue in the new round, it still caps at 3 reloads
    for (let i = 0; i < 4; i++) {
      w.frameLoad();
      w.advance(16_000);
    }
    assert.equal(w.reloads, 6, `${label}: new round still caps at 3 reloads`);
  }
});

test("returning during the 10-minute cooldown after hitting the cap does not trigger extra reloads", () => {
  const HOUR = 60 * 60_000;
  const w = lifecycle({ ttlMs: HOUR, realReload: true });
  w.setAlive(false);
  for (let i = 0; i < 4; i++) {
    w.frameLoad();
    w.advance(16_000);
  }
  assert.equal(w.reloads, 3);
  // 5 minutes later (inside 10-minute cooldown): returning via visibilitychange, focus, or pageshow must not reload
  w.hide();
  w.advance(5 * 60_000);
  w.show();
  w.focus();
  w.pageshow(true);
  w.advance(5_000);
  assert.equal(w.reloads, 3, "no extra reload during cooldown");
  // After cooldown passes (>10 min total), BFCache/return triggers recovery
  w.advance(6 * 60_000);
  w.pageshow(true);
  w.advance(2_000);
  assert.equal(w.reloads, 4, "recovers once cooldown has elapsed");
});

test("pageDocument renders [[待补充：…]] as yellow wd-todo badges and strips empty {{}} outside code/script/style/title", () => {
  const src = `<!doctype html><html><head><title>[[待补充：标题]]</title><style>/* [[待补充：样式]] */</style></head><body><p>联系：[[待补充：电话或微信]]，[[To confirm: {{}}phone]]，[[TODO: price]]</p><p>正文 {{}} 清理</p><code>{{}} [[待补充：代码]]</code><script>const x = "[[待补充：脚本]] {{}}";</script></body></html>`;
  const out = doc(src);
  assert.match(out, /\.wd-todo\{[^}]*#fff3bf[^}]*#f0b400/);
  assert.match(out, /<span class="wd-todo">待补充：电话或微信<\/span>/);
  assert.match(out, /<span class="wd-todo">To confirm: phone<\/span>/);
  assert.match(out, /<span class="wd-todo">TODO: price<\/span>/);
  assert.doesNotMatch(out, /<p>[^<]*\{\{\s*\}\}/);
  assert.match(out, /<title>\[\[待补充：标题\]\]<\/title>/);
  assert.match(out, /<code>\{\{\}\} \[\[待补充：代码\]\]<\/code>/);
  assert.match(out, /const x = "\[\[待补充：脚本\]\] \{\{\}\}"/);
});

test("pageDocument never corrupts quoted HTML attributes containing > before [[待补充]] or {{}}", () => {
  const aTag = `<a title="面积 > 100㎡，[[待补充：面积]]">户型图</a>`;
  const btnTag = `<button onclick="if(2>1){alert('[[待补充：总价]]')}">算总价</button>`;
  const singleQ = `<button onclick='if(2>1){alert("[[待补充：单价]]")}'>单价</button>`;
  const alpineTag = `<div x-data="{f:x=>x, s:'{{}}'}">ok</div>`;
  const out = doc(`<!doctype html><html><body>${aTag}${btnTag}${singleQ}${alpineTag}<p>[[待补充：正文]]</p></body></html>`);
  assert.ok(out.includes(aTag), "double-quoted title with > and [[待补充]] stays untouched");
  assert.ok(out.includes(btnTag), "double-quoted onclick with > and [[待补充]] stays untouched");
  assert.ok(out.includes(singleQ), "single-quoted onclick with > and [[待补充]] stays untouched");
  assert.ok(out.includes(alpineTag), "attribute with => and {{}} stays untouched");
  assert.ok(out.includes(`<span class="wd-todo">待补充：正文</span>`), "visible text outside attributes still gets badge");
});

test("pageDocument does not double-escape HTML entities inside [[待补充：…]]", () => {
  const out = doc(`<!doctype html><html><body><p>[[待补充：研发 &amp; 售后]]</p><p>[[待补充：&quot;报价&quot;&nbsp;单]]</p></body></html>`);
  assert.ok(out.includes(`<span class="wd-todo">待补充：研发 &amp; 售后</span>`), "preserves &amp; without double-escaping");
  assert.ok(out.includes(`<span class="wd-todo">待补充：&quot;报价&quot;&nbsp;单</span>`), "preserves &quot; and &nbsp;");
  assert.doesNotMatch(out, /&amp;(?:amp|quot|nbsp);/, "must not contain double-escaped entities");
});

test("pageDocument never injects <span> inside <svg>, <math>, <option>, or raw-text/plaintext elements", () => {
  const svg = `<svg viewBox="0 0 320 180"><rect width="50" height="60"/><text>[[待补充：二季度]]</text><text>110</text></svg>`;
  const math = `<math><mi>[[待补充：系数]]</mi><mo>+</mo><mn>1</mn></math>`;
  const selectClosed = `<select><option>[[待补充：城市]]</option><option>北京</option></select>`;
  const selectUnclosed = `<select><option>[[待补充：部门]]<option>研发</select>`;
  const rawElems = [
    `<noscript>[[待补充：启用脚本]]</noscript>`,
    `<iframe>[[待补充：回退文案]]</iframe>`,
    `<noembed>[[待补充：无插件]]</noembed>`,
    `<noframes>[[待补充：无框架]]</noframes>`,
  ].join("");
  const out = doc(`<!doctype html><html><body>${svg}${math}${selectClosed}${selectUnclosed}${rawElems}<p>[[待补充：正文]]</p></body></html>`);
  assert.ok(out.includes(svg), "svg content stays untouched so browser never breaks out of SVG");
  assert.ok(out.includes(math), "math content stays untouched");
  assert.ok(out.includes(selectClosed), "closed option content stays untouched");
  assert.ok(out.includes(selectUnclosed), "unclosed option content stays untouched without leaking skip state past </select>");
  assert.ok(out.includes(rawElems), "noscript/iframe/noembed/noframes stay untouched");
  assert.ok(out.includes(`<span class="wd-todo">待补充：正文</span>`), "normal body text after skipped elements still gets badge");

  const withPlaintext = doc(`<!doctype html><html><body><p>[[待补充：前面]]</p><plaintext>[[待补充：后面]]</plaintext><p>[[待补充：仍在plaintext中]]</p></body></html>`);
  assert.ok(withPlaintext.includes(`<span class="wd-todo">待补充：前面</span>`), "text before <plaintext> gets badge");
  assert.ok(withPlaintext.includes(`<plaintext>[[待补充：后面]]</plaintext><p>[[待补充：仍在plaintext中]]</p>`), "everything after <plaintext> stays untouched");
});
