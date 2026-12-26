import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { decodeEntities, trackerScript } from "@webdeck/deck";
import { slidesReader } from "./frame";

const STORED = `<!DOCTYPE html>\n<html lang="en">\n<head>\n<title>T</title>\n</head>\n<body>\n<main class="wd-deck">\n<title>not this</title>\n</main>\n<script>\nruntime\n</script>\n</body>\n</html>\n`;
const PASS = "pass-for-this-visit";

/** The reader's page with its scripts running: what the frame may send, and what became of it. */
function open(url: string) {
  const html = slidesReader({ html: STORED, lang: "en", title: "T", langs: ["en", "de"], end: "", head: trackerScript({ endpoint: "/p/s/visit", version: 1, visit: PASS, pollUrl: "/v" }) });
  const style: Record<string, unknown> = {}, beacons: string[] = [], toFrame: unknown[] = [], gone: string[] = [];
  let now = 1_000_000;
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const on = (type: string, fn: (e: unknown) => void) => { (listeners[type] ??= []).push(fn); };
  const fire = (type: string, e: unknown = {}) => { for (const fn of listeners[type] ?? []) fn(e); };
  const location = Object.assign(new URL(url), { assign: (to: string) => { gone.push(to); } });
  const given: string[] = [];
  const frame = { name: "", focus() { given.push("focus"); }, blur() { given.push("blur"); }, contentWindow: { postMessage: (m: unknown) => { toFrame.push(JSON.parse(JSON.stringify(m))); } } };
  const doc = { activeElement: frame as unknown, body: {}, referrer: "", documentElement: { lang: "en", style: { setProperty: (k: string, v: unknown) => { style[k] = v; } } }, addEventListener: on, getElementById: (id: string) => (id === "wd-slides" ? { content: { firstElementChild: frame }, replaceWith() {} } : null) };
  const window: Record<string, unknown> = { addEventListener: on, dispatchEvent: (e: { type: string }) => fire(e.type, e) };
  class CustomEvent { type: string; detail: unknown; constructor(type: string, o: { detail: unknown }) { this.type = type; this.detail = o.detail; } }
  const context = {
    window, document: doc, location, history: { replaceState: (_: unknown, __: string, hash: string) => { location.hash = hash; } }, CustomEvent, URLSearchParams, URL, Blob: class { text: string; constructor(p: string[]) { this.text = p[0]; } },
    navigator: { language: "en", sendBeacon: (_: string, b: string | { text: string }) => { beacons.push(typeof b === "string" ? b : b.text); } }, screen: { width: 1, height: 1 }, localStorage: { getItem: () => "visitor-1", setItem() {} },
    Date: { now: () => now }, setTimeout: () => 0, clearTimeout() {}, setInterval() {}, crypto, Intl, console,
  };
  vm.createContext(context);
  const page = html.replace(/ srcdoc="[^"]*"/, "");
  for (const m of page.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], context);
  return {
    name: () => JSON.parse(frame.name), given, doc, style, location, gone, toFrame, fire,
    send: (data: unknown, source: unknown = frame.contentWindow) => fire("message", { source, data }),
    wait: (ms: number) => { now += ms; },
    /** Ends the visit: everything the tracker recorded. */
    visit() { fire("pagehide"); const all = beacons.map((b) => JSON.parse(b)); return { ...all.at(-1), ev: all.flatMap((b) => b.ev).map(({ ts: _, ...e }: Record<string, unknown>) => e) }; },
  };
}
const state = (slide: unknown, more = {}) => ({ type: "wd:state", slide, total: 5, mode: "web", ...more });

test("the frame starts on the slide and in the mode of the address", () => {
  assert.deepEqual(open("https://x.test/p/s#/3").name(), { slide: 3, mode: "" });
  assert.deepEqual(open("https://x.test/p/s?mode=present").name(), { slide: 0, mode: "present" });
  assert.deepEqual(open("https://x.test/p/s?mode=%22x#/abc").name(), { slide: 0, mode: "" });
});

test("the focus is given again once, to a frame whose first word is that it has none, and never taken from a control outside", () => {
  const after = (first: object, on?: (p: ReturnType<typeof open>) => unknown) => { const p = open("https://x.test/p/s"); if (on) p.doc.activeElement = on(p); p.given.length = 0; p.send(state(1, first)); return [p, p.given.join()] as const; };
  const [p, given] = after({ focus: false });
  assert.equal(given, "blur,focus");
  p.send(state(2, { focus: false }));
  assert.equal(p.given.join(), "blur,focus", "only the first time");
  assert.equal(after({ focus: false }, (p) => p.doc.body)[1], "blur,focus");
  assert.equal(after({ focus: false }, () => ({ tagName: "INPUT" }))[1], "", "a control outside");
  for (const focus of [true, undefined, null, 0, "", "false", {}]) assert.equal(after({ focus })[1], "", String(focus));
  const [late] = after({});
  late.send(state(2, { focus: false }));
  assert.equal(late.given.join(), "", "not when it comes later");
});

test("a visit: time on each slide, scrolling, clicks, source, and the address follows the slide", () => {
  const p = open("https://x.test/p/s?s=wa");
  p.send(state(1));
  p.fire("load");
  p.wait(3000);
  p.send(state(2));
  p.send({ type: "wd:scroll", p: 40 });
  p.wait(7000);
  p.send({ type: "wd:click", track: "", url: "https://wa.me/123", href: "https://wa.me/123", download: false });
  assert.equal(p.location.hash, "#/2");
  const v = p.visit();
  assert.deepEqual([v.vid, v.src, v.mode, v.token, v.dl], ["visitor-1", "wa", "web", PASS, "en"]);
  assert.deepEqual(v.ev, [{ t: "open", ref: "" }, { t: "enter", s: 1 }, { t: "leave", s: 1, d: 3000, sc: 0 }, { t: "enter", s: 2 }, { t: "click", a: "whatsapp", h: "https://wa.me/123" }, { t: "leave", s: 2, d: 7000, sc: 40 }, { t: "close" }]);
});

test("a page that has loaded before its slides say where they are counts the time on the slide it opened at", () => {
  const p = open("https://x.test/p/s#/3");
  p.fire("load");
  p.send(state(3));
  p.wait(10_000);
  p.send(state(1));
  p.wait(5_000);
  assert.deepEqual(p.visit().ev.filter((e: { t: string }) => e.t === "leave").map((e: { s: number; d: number }) => [e.s, e.d]), [[3, 10_000], [1, 5_000]]);
});

test("what the frame sends out of form or range changes nothing", () => {
  const p = open("https://x.test/p/s");
  p.send(state(1));
  for (const bad of [
    null, "wd:state", 5, state("2"), state(0), state(-1), state(1.5), state(6), state(Infinity), state(2, { total: 1e9 }), state(2, { mode: "<b>" }), state(2, { mode: null }),
    { type: "wd:scroll", p: 101 }, { type: "wd:scroll", p: "9" }, { type: "wd:scroll", p: NaN },
    { type: "wd:click", track: "x".repeat(41), url: "", href: "", download: false }, { type: "wd:click", track: {}, url: "", href: "", download: false }, { type: "wd:click" },
    { type: "wd:app", url: "https://evil.test/" }, { type: "wd:app", url: "javascript:mailto:1" }, { type: "wd:app", url: " //evil.test" }, { type: "wd:app", url: "data:text/html,1" }, { type: "wd:app", url: ["mailto:a@b.c"] }, { type: "wd:app" }, { type: "wd:lang", lang: "fr" }, { type: "wd:lang", lang: "//evil.test" }, { type: "wd:lang" },
    { type: "wd:email", email: "other@example.com" }, { type: "wd:go", slide: 3 }, { type: "webdeck:click" },
  ]) p.send(bad);
  p.send(state(3), {});
  assert.equal(p.location.hash, "#/1");
  assert.deepEqual(p.gone, []);
  const v = p.visit();
  assert.equal(v.token, PASS);
  assert.deepEqual(v.ev.map((e: { t: string }) => e.t), ["open", "enter", "leave", "close"]);
});

test("the pages of paper the slides ask for are taken only as a whole number between the slides there are and a limit", () => {
  const p = open("https://x.test/p/s"), pages = (n: unknown) => { p.send({ type: "wd:pages", pages: n }); return p.style["--wd-pages"]; };
  assert.equal(pages(9), undefined, "not before the slides have said how many they are");
  p.send(state(1));
  assert.equal(pages(9), 9);
  for (const bad of [4, 0, -9, 9.5, 2001, 1e9, Infinity, NaN, "12", [12], null, undefined, "1;height:9999999px"]) assert.equal(pages(bad), 9, String(bad));
  p.send({ type: "wd:pages", pages: 12 }, {});
  assert.equal(p.style["--wd-pages"], 9, "from the frame alone");
  assert.equal(pages(5), 5);
  assert.equal(pages(2000), 2000);
});

test("choosing a language opens this link in it", () => {
  const p = open("https://x.test/p/s?s=qr#/2");
  p.send({ type: "wd:lang", lang: "de" });
  assert.deepEqual(p.gone, ["/p/s?lang=de"]);
});

test("a slide typed into the address is passed to the frame", () => {
  const p = open("https://x.test/p/s");
  p.send(state(1));
  p.location.hash = "#/4";
  p.fire("hashchange");
  assert.deepEqual(p.toFrame, [{ type: "wd:go", slide: 4 }]);
});

test("the slides' document gives up connections before anything in it, and never holds the pass its visit is recorded with", () => {
  const html = slidesReader({ html: STORED, lang: "en", title: "T", langs: ["en"], end: "<i>end</i>", head: trackerScript({ endpoint: "/p/s/visit", version: 1, visit: PASS }) });
  const doc = decodeEntities(html.match(/ srcdoc="([^"]*)"/)![1]);
  assert.match(doc, /^<!DOCTYPE html>\n<html lang="en">\n<head><meta http-equiv="Content-Security-Policy" content="connect-src 'none'"><script>/);
  assert.ok(doc.indexOf("<i>end</i>") > doc.indexOf("runtime"));
  assert.ok(!doc.includes(PASS));
  assert.match(html, / allow="fullscreen \*"/, "WebKit and Firefox do not count the frame, which has no origin, as its own");
  assert.match(html, /<title>T<\/title>/);
  assert.ok(!html.replace(/ srcdoc="[^"]*"/, "").includes("not this"), "a title written in a slide does not name the page");
});

test("a web address opens in a new tab; the page around the slides follows a mail, phone or chat link", () => {
  const html = slidesReader({ html: STORED, lang: "en", title: "T", langs: ["en"], end: "", head: "" });
  const doc = decodeEntities(html.match(/ srcdoc="([^"]*)"/)![1]), code = doc.match(/<script>([^<]*wd:click[\s\S]*?)<\/script>/)![1];
  assert.ok(doc.indexOf(code) < doc.indexOf("<main"), "clicks are handled before there is a link to click");
  const on: Record<string, (e: unknown) => void> = {}, posted: { type: string; url: string }[] = [];
  const window = { name: "{}" }, document = { addEventListener: (k: string, f: (e: unknown) => void) => { on[k] = f; } };
  new Function("window", "document", "parent", "history", "location", code)(window, document, { postMessage: (m: (typeof posted)[number]) => posted.push(m) }, {}, {});
  /** What a click does: the tab the browser opens it in, and whether it is left to the page around. */
  const click = (href: string): { tab: string | null; stopped: boolean; toPage: unknown[] } => {
    const set: Record<string, string> = { href };
    const a = { href, getAttribute: (n: string) => set[n] ?? null, setAttribute: (n: string, v: string) => { set[n] = v; }, hasAttribute: (n: string) => n in set, closest: (s: string) => (s === "#wd-lang" ? null : a) };
    let stopped = false;
    posted.length = 0;
    on.click({ target: a, preventDefault: () => { stopped = true; } });
    assert.equal(posted[0].type, "wd:click", "it is reported for the visit");
    return { tab: set.target ?? null, stopped, toPage: posted.filter((m) => m.type === "wd:app") };
  };
  for (const url of ["https://wa.me/123", "http://example.com/"]) assert.deepEqual(click(url), { tab: "_blank", stopped: false, toPage: [] });
  for (const url of ["mailto:a@example.com?body=" + "x".repeat(3000), "tel:+4930123456", "whatsapp://send?phone=1"]) {
    const did = click(url), sent = { type: "wd:app", url };
    assert.deepEqual(did, { tab: null, stopped: true, toPage: [sent] });
    const p = open("https://x.test/p/s");
    p.send(sent);
    assert.deepEqual(p.gone, [url]);
  }
});
