// Temporary: what empties WebKit's undo in the "Advanced" box, and which ways of updating the preview do not. It measures and judges nothing:
// each line says what was done and what undo did after it.
//   causes.mts chromium | firefox | webkit <folder build.mjs wrote> [1 | 2 | 3, one part alone]
import { launch, serve, type Engine } from "./serve.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const [engine, built, only] = process.argv.slice(2) as [Engine, string, string?];
const part = (n: string) => !only || only === n;

/** In the page: ways to put another document into the frame `f`. `html` carries a policy and scripts with a nonce, as sealSlides makes it. */
const WAYS = `
const nonceOf = (html) => /script-src 'nonce-([^']+)'/.exec(html)?.[1];
const parsed = (html) => {
  const next = new DOMParser().parseFromString(html, "text/html"), nonce = nonceOf(html), own = [];
  for (const s of next.querySelectorAll("script")) { if (s.getAttribute("nonce") === nonce) own.push(s.textContent); s.remove(); }
  return { next, own };
};
const runOwn = (doc, own, nonce) => { for (const text of own) { const s = doc.createElement("script"); s.nonce = nonce; s.textContent = text; doc.head.append(s); s.remove(); } };
const first = new WeakMap();
const nonceIn = (f, html) => { if (!first.has(f)) first.set(f, nonceOf(f.getAttribute("srcdoc"))); return first.get(f); };
const WAYS = {
  srcdoc: (f, html) => { f.srcdoc = html; },
  keep: () => {},
  write: (f, html) => { const n = nonceIn(f, html), d = f.contentDocument; d.open(); d.write(html.replaceAll(nonceOf(html), n)); d.close(); },
  writeOtherNonce: (f, html) => { const d = f.contentDocument; d.open(); d.write(html); d.close(); },
  writeNoPolicy: (f, html) => { const n = nonceIn(f, html), d = f.contentDocument; d.open(); d.write(html.replaceAll(nonceOf(html), n).replace(/<meta http-equiv[^>]*>/, "")); d.close(); },
  openOnly: (f) => { const d = f.contentDocument; d.open(); d.close(); },
  // the old listeners go with open(), the policy stays, and no script of the new document is ever one the parser would run
  openThenNodes: (f, html) => { const n = nonceIn(f, html), d = f.contentDocument, { next, own } = parsed(html); next.querySelector("meta[http-equiv]")?.remove(); d.open(); d.write("<!doctype html>"); d.close(); if (d.documentElement) d.replaceChild(d.adoptNode(next.documentElement), d.documentElement); else d.append(d.adoptNode(next.documentElement)); runOwn(d, own, n); },
  nodes: (f, html) => { const n = nonceIn(f, html), d = f.contentDocument, { next, own } = parsed(html); next.querySelector("meta[http-equiv]")?.remove(); d.replaceChild(d.adoptNode(next.documentElement), d.documentElement); runOwn(d, own, n); },
  body: (f, html) => { const { next } = parsed(html); f.contentDocument.body.innerHTML = next.body.innerHTML; },
  newFrame: (f, html) => { const n = document.createElement("iframe"); n.srcdoc = html; f.replaceWith(n); },
  newFrameFirst: (f, html) => { const n = document.createElement("iframe"); n.srcdoc = html; f.after(n); setTimeout(() => f.remove(), 300); },
  addFrame: (f, html) => { const n = document.createElement("iframe"); n.srcdoc = html; f.after(n); },
  addEmptyFrame: (f) => { f.after(document.createElement("iframe")); },
  removeFrame: (f) => { f.remove(); },
  address: (f) => { f.contentWindow.location.replace("/other"); },
  blob: (f, html) => { f.src = URL.createObjectURL(new Blob([html], { type: "text/html" })); f.removeAttribute("srcdoc"); },
};`;

/** A box beside a frame; nothing of ours. */
const SMALL = `<!doctype html><meta charset="utf-8"><textarea id="t" rows="4">old text</textarea><div id="h"></div><script>${WAYS}
const t = document.getElementById("t");
const doc = (n) => { const k = "n" + n + Math.random().toString(36).slice(2); return '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="script-src \\'nonce-' + k + '\\'"><title>' + n + '</title></head><body><p id="p" contenteditable="true">version ' + n + '</p><img src="data:," onerror="parent.ran.push(\\'attribute ' + n + '\\')"><script>parent.ran.push("theirs ' + n + '")<\\/script><script nonce="' + k + '">parent.ran.push("own ' + n + '")<\\/script></body></html>'; };
window.ran = [];
const VALUES = { sameValue: () => { t.value = t.value; }, otherValue: () => { t.value += "!"; }, defaultValue: () => { t.defaultValue = t.value; } };
const start = (sandbox) => { const f = document.createElement("iframe"); if (sandbox) f.setAttribute("sandbox", "allow-scripts"); f.srcdoc = doc(1); document.getElementById("h").append(f); };
const act = (names) => { for (const name of names) if (VALUES[name]) VALUES[name](); else WAYS[name](document.querySelector("iframe"), doc(2)); };
const told = [];
for (const kind of ["keydown", "beforeinput"]) t.addEventListener(kind, (e) => { if (/^z$/i.test(e.key ?? "") || /^history/.test(e.inputType ?? "")) told.push(e.key ? "key" : e.inputType); });
let onInput = null;
t.addEventListener("input", () => { const names = onInput; onInput = null; if (names) act(names); });
</script>`;

const browser = await launch(engine);
const { site, stop } = await serve(built, { "/small": SMALL, "/other": "<!doctype html><p>another address</p>" });
console.log(`${engine} ${browser.version()}`);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lines: string[] = [];
const line = (s: string) => { lines.push(s); console.log(s); };
const canUndo = (page: any) => page.evaluate(() => document.queryCommandEnabled("undo"));
const open = async (path: string, before?: string) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  if (before) await context.addInitScript(before);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e: unknown) => line(`note ${engine}: page error ${String(e).slice(0, 200)}`));
  await page.goto(site + path);
  return { page, close: () => context.close() };
};
const KEY = "ControlOrMeta+z";
/** Runs `jobs`, four at a time. */
async function all(n: string, jobs: (() => Promise<string>)[]) {
  if (!part(n)) return;
  const said: string[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < jobs.length) { const i = next++; said[i] = await jobs[i]().catch((e) => `BROKE OFF ${String(e).split("\n")[0].slice(0, 160)}`); } }));
  said.forEach(line);
}

type How = "paste" | "type";
const put = async (page: any, how: How) => {
  if (how === "paste") await page.evaluate(() => document.execCommand("insertText", false, "pasted whole"));
  else await page.keyboard.type("abc", { delay: 40 });
};

line("== 1. a plain box beside a plain frame: what is done to the frame or the value, during the input or 100 ms after it, then undo");
const small = (names: string[], how: How, when: "during" | "after", undo: "key" | "command", sandbox = false, frame = true) => async () => {
  const { page, close } = await open("/small");
  if (frame) await page.evaluate((s: boolean) => (globalThis as any).eval("start")(s), sandbox);
  await pause(250);
  await page.evaluate(() => { (window as any).ran.length = 0; });
  await page.focus("#t");
  await page.keyboard.press("ControlOrMeta+a");
  if (when === "during") await page.evaluate((n: string[]) => (0, eval)(`onInput = ${JSON.stringify(n)}`), names);
  await put(page, how);
  if (when === "after") { await pause(100); await page.evaluate((n: string[]) => (0, eval)(`act(${JSON.stringify(n)})`), names); }
  const soon = await canUndo(page);
  await pause(600);
  const late = await canUndo(page), full = await page.inputValue("#t");
  if (undo === "command") await page.evaluate(() => document.execCommand("undo")); else for (let i = 0; i < (how === "paste" ? 1 : 3); i++) await page.keyboard.press(KEY);
  await pause(60);
  if (full === "old text") throw new Error("nothing got into the box");
  const text = await page.inputValue("#t"), mode = frame && !sandbox ? await page.evaluate(() => document.querySelector("iframe")?.contentDocument?.compatMode) : "", ran = await page.evaluate(() => (window as any).ran.join(", "));
  const told = await page.evaluate(() => (0, eval)('told.join("+")'));
  await close();
  return `${text === full ? "UNDO LOST" : text === "old text" ? "undo works" : `undo gave ${JSON.stringify(text)}`} | ${frame ? names.join("+") || "nothing" : "no frame at all"}${sandbox ? " (sandboxed)" : ""} | ${how}, ${when}, ${undo} | undo enabled at once ${soon}, later ${late} | scripts that ran: ${ran || "none"} | ${mode} | the box was told: ${told || "nothing"}`;
};
const FRAMES = ["srcdoc", "write", "writeOtherNonce", "writeNoPolicy", "openOnly", "openThenNodes", "nodes", "body", "newFrame", "newFrameFirst", "addFrame", "addEmptyFrame", "removeFrame", "address", "blob"];
await all("1", [
  small([], "paste", "after", "key", false, false), small([], "type", "after", "key", false, false), small([], "paste", "after", "key"),
  ...FRAMES.flatMap((n) => [small([n], "paste", "after", "key"), small([n], "paste", "during", "command"), small([n], "type", "after", "key")]),
  small(["srcdoc"], "paste", "after", "key", true),
  ...["sameValue", "otherValue", "defaultValue"].flatMap((n) => [small([n], "paste", "during", "key"), small([n], "paste", "after", "key")]),
  small(["sameValue", "srcdoc"], "paste", "during", "key"), small(["srcdoc", "sameValue"], "paste", "during", "key"),
  small(["sameValue", "write"], "paste", "during", "key"), small(["write", "sameValue"], "paste", "during", "key"),
]);

line("== 2. words typed in the frame first, then in the box, then undo six times from the box: whose words go");
await all("2", ["keep", "srcdoc", "write", "openThenNodes", "nodes"].map((n) => async () => {
  const { page, close } = await open("/small");
  await page.evaluate(() => (0, eval)("start(false)"));
  await pause(250);
  await page.frameLocator("iframe").locator("#p").click();
  await page.keyboard.type("XY", { delay: 40 });
  await page.click("#t");
  await page.keyboard.press("ControlOrMeta+a");
  await put(page, "paste");
  await page.evaluate((w: string) => (0, eval)(`act(["${w}"])`), n);
  await pause(400);
  const seen: string[] = [];
  for (let i = 0; i < 6; i++) { await page.keyboard.press(KEY); await pause(40); seen.push(`${await page.inputValue("#t")} / ${await page.evaluate(() => document.querySelector("iframe")!.contentDocument!.getElementById("p")?.textContent)}`); }
  await close();
  return `${n}: box / frame after each undo: ${seen.join(" ; ")}`;
}));

/** Runs before the studio: takes down every write to the box, every new document of the preview, and puts `way` in place of the reload. */
const watch = (way: string) => `${WAYS}
const log = [], t0 = performance.now(), say = (what) => log.push(Math.round(performance.now() - t0) + " " + what);
window.studioLog = log;
const V = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
Object.defineProperty(HTMLTextAreaElement.prototype, "value", { ...V, set(v) { say(v === V.get.call(this) ? "value written, the same" : "VALUE WRITTEN, ANOTHER"); V.set.call(this, v); } });
const set = Element.prototype.setAttribute;
Element.prototype.setAttribute = function (name, value) {
  if (this.tagName !== "IFRAME" || name.toLowerCase() !== "srcdoc" || !this.hasAttribute("srcdoc")) { if (this.tagName === "IFRAME" && name.toLowerCase() === "srcdoc") say("first document"); return set.call(this, name, value); }
  say("new document for the preview (${way})");
  if ("${way}" === "srcdoc") set.call(this, name, value); else { const kept = this.getAttribute("srcdoc"); WAYS["${way}"](this, String(value)); if (this.getAttribute("srcdoc") !== kept) say("srcdoc changed"); }
};
document.addEventListener("load", (e) => { if (e.target.tagName === "IFRAME") say("preview loaded"); }, true);
document.addEventListener("input", () => say("input"), true);
let could = null;
setInterval(() => { const can = document.queryCommandEnabled("undo"); if (can !== could) { could = can; say("undo " + (can ? "possible" : "NOT possible")); } }, 5);`;

line("== 3. the real studio, its Advanced box, with the preview updated in each way; first line of each is what undo did, second is what happened when (ms)");
const PASTE = "## Pasted one\n\nalpha\n\n---\n\n## Pasted two\n\nbeta";
await all("3", ["srcdoc", "keep", "write", "openThenNodes"].flatMap((way) => (["paste", "type"] as const).map((how) => async () => {
  const { page, close } = await open("/studio?tab=text", watch(way));
  const box = page.locator('aside textarea[aria-label^="Slide"], aside textarea[aria-label^="Page"]').first();
  await page.locator("iframe").waitFor();
  if (!await box.isVisible()) await page.getByRole("button", { name: "Advanced", exact: true }).click();
  await box.waitFor();
  await pause(700);
  await box.click();
  const old = await box.inputValue();
  await page.keyboard.press("ControlOrMeta+a");
  await page.evaluate(() => { (window as any).studioLog.length = 0; });
  if (how === "paste") await page.evaluate((s: string) => document.execCommand("insertText", false, s), PASTE); else await page.keyboard.type("# Typed", { delay: 60 });
  await pause(900);
  const full = await box.inputValue(), shows = await page.evaluate((w: string) => document.querySelector("iframe")!.contentDocument!.body.innerText.includes(w), how === "paste" ? "alpha" : "Typed");
  if (full === old) { await close(); throw new Error(`${way}, ${how}: nothing got into the box`); }
  const undos: string[] = [];
  for (let i = 0; i < 9 && await box.inputValue() !== old; i++) { await page.keyboard.press(KEY); await pause(250); undos.push(await box.inputValue() === old ? "back to the old text" : (await box.inputValue()).slice(0, 14)); }
  const back = await box.inputValue() === old, booted = await page.evaluate(() => (document.querySelector("iframe")!.contentWindow as any).webdeck?.total);
  const log = await page.evaluate(() => (window as any).studioLog.join(" · "));
  await close();
  return `${back ? "undo works" : undos.every((u) => u === full.slice(0, 14)) ? "UNDO LOST" : "UNDO LOST or partly"} | ${way} | ${how} | the preview shows it: ${shows}, slides in its runtime at the end: ${booted} | after each undo: ${JSON.stringify(undos)}\n     ${log.slice(0, 1500)}`;
})));

await browser.close();
stop();
if (lines.some((l) => l.startsWith("BROKE OFF"))) process.exitCode = 1;
console.log(`lines (${engine}): ${lines.length}, broke off ${lines.filter((l) => l.startsWith("BROKE OFF")).length}`);
