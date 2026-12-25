import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { renderPdf } from "../../apps/web/lib/slides/pdf";

const after = join(import.meta.dirname, "../.."), before = "/tmp/before", changed = "/tmp/changed";
process.env.CHROMIUM_PATH = chromium.executablePath();
const adapted = (JSON.parse(readFileSync(join(after, "themes/index.json"), "utf8")).themes as { slug: string; source?: string }[]).filter((t) => t.source).map((t) => t.slug);
const fixtures = ["proposal-filled", "report-zh"];

// a third version, with one colour a little different: the comparison has to see it
mkdirSync(`${changed}/packages`, { recursive: true });
for (const d of ["packages/deck", "themes", "runtime", "scripts"]) cpSync(join(after, d), join(changed, d), { recursive: true });
cpSync(join(after, "package.json"), `${changed}/package.json`);
symlinkSync(join(after, "node_modules"), `${changed}/node_modules`);
for (const slug of adapted) {
  const p = `${changed}/themes/${slug}/theme.css`, css = readFileSync(p, "utf8");
  const next = `${css}\n.slide h1, .slide h2, .slide p { color: #7a1020 !important; }\n`;
  writeFileSync(p, next);
}
execFileSync("node", [`${changed}/packages/deck/scripts/gen-runtime.mjs`]);

const browser = await chromium.launch();
type Pictures = Map<string, Buffer>;
/** What the font service answered, once for each address: every version of a page gets the same fonts. */
const answers = new Map<string, Promise<{ status: number; headers: Record<string, string>; body: Buffer }>>();
const failed: string[] = [];
async function sameFonts(route: any) {
  const url = route.request().url();
  if (!/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(url)) return url.startsWith("file:") ? route.continue() : route.abort();
  if (!answers.has(url)) answers.set(url, (async () => {
    for (let n = 0; ; n++) try {
      const res = await fetch(url, { headers: { "user-agent": await agent } });
      if (!res.ok) throw new Error(String(res.status));
      return { status: 200, headers: { "content-type": res.headers.get("content-type")!, "access-control-allow-origin": "*" }, body: Buffer.from(await res.arrayBuffer()) };
    } catch (e) { failed.push(`${url.slice(0, 80)} ${e}`); if (n === 4) throw e; }
  })());
  await route.fulfill(await answers.get(url)!);
}
const agent = (async () => { const page = await browser.newPage(); const ua = await page.evaluate(() => navigator.userAgent); await page.close(); return ua; })();
async function pictures(root: string, slug: string, fixture: string, cached = true): Promise<Pictures> {
  const dir = mkdtempSync("/tmp/pics-"), found: Pictures = new Map();
  const md = readFileSync(join(after, `examples/fixtures/${fixture}.md`), "utf8").replace(/^---\n([^]*?)\n---\n/, (_, fm: string) => `---\n${fm.split("\n").filter((l) => !/^theme\s*:/.test(l)).join("\n")}\ntheme: ${slug}\n---\n`);
  writeFileSync(`${dir}/in.md`, md);
  if (fixture === "report-zh") cpSync(join(after, "examples/fixtures/report-zh.data.json"), `${dir}/in.data.json`);
  execFileSync(process.execPath, ["--import", "tsx", join(root, "scripts/build-deck.ts"), `${dir}/in.md`, `${dir}/out.html`], { cwd: after });
  const html = readFileSync(`${dir}/out.html`, "utf8");
  if (!html.includes(`data-theme="${slug}"`)) throw new Error(`${slug}: another theme was built`);
  for (const [view, width, height] of [["desktop", 1280, 800], ["phone", 390, 844]] as const) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    page.on("requestfailed", (r) => failed.push(`${r.url().slice(0, 90)} ${r.failure()?.errorText}`));
    if (cached) await page.route("**/*", sameFonts);
    await page.goto(pathToFileURL(`${dir}/out.html`).href, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    found.set(`${view} web`, await page.screenshot({ fullPage: true, animations: "disabled" }));
    if (view === "desktop") {
      await page.goto(`${pathToFileURL(`${dir}/out.html`).href}?mode=present`, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      for (let n = 1, total = await page.evaluate(() => (window as any).webdeck.total); n <= total; n++) {
        await page.evaluate((n) => (window as any).webdeck.go(n), n);
        await page.waitForTimeout(150);
        found.set(`slide ${n}`, await page.screenshot({ animations: "disabled" }));
      }
      found.set("fonts", Buffer.from(await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family} ${f.weight} ${f.style} ${f.unicodeRange.slice(0, 24)}`).sort().join("; "))));
    }
    await page.close();
  }
  writeFileSync(`${dir}/out.pdf`, await renderPdf(html, async () => null));
  execFileSync("pdftoppm", ["-r", "96", "-png", `${dir}/out.pdf`, `${dir}/pdf`]);
  for (const f of readdirSync(dir).filter((f) => /^pdf.*\.png$/.test(f)).sort()) found.set(f, readFileSync(join(dir, f)));
  rmSync(dir, { recursive: true });
  return found;
}
const differing = (a: Pictures, b: Pictures) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => k !== "fonts" && !(a.has(k) && b.has(k) && a.get(k)!.equals(b.get(k)!)));

/** How many points of two pictures differ, and in which part. */
async function points(a?: Buffer, b?: Buffer) {
  if (!a || !b) return "one is missing";
  const [x, y] = await Promise.all([loadImage(a), loadImage(b)]);
  if (x.width !== y.width || x.height !== y.height) return `${x.width}x${x.height} and ${y.width}x${y.height}`;
  const data = [x, y].map((im) => { const c = createCanvas(im.width, im.height).getContext("2d"); c.drawImage(im, 0, 0); return c.getImageData(0, 0, im.width, im.height).data; });
  let n = 0, l = 1e9, t = 1e9, r = 0, d = 0, most = 0;
  for (let i = 0; i < data[0].length; i += 4) { const by = Math.max(...[0, 1, 2].map((k) => Math.abs(data[0][i + k] - data[1][i + k]))); if (by) { n++; most = Math.max(most, by); const p = i / 4, px = p % x.width, py = (p / x.width) | 0; l = Math.min(l, px); r = Math.max(r, px); t = Math.min(t, py); d = Math.max(d, py); } }
  return `${n} points, by up to ${most}, in ${l},${t} to ${r},${d} of ${x.width}x${x.height}`;
}

// The PDF has a browser of its own. What it would ask the font service for, it gets from the same answers.
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  const own = await launch(options), newPage = own.newPage.bind(own);
  own.newPage = async (o) => {
    const page = await newPage(o), route = page.route.bind(page);
    page.route = (url: any, handler: any) => route(url, (r: any) => handler(new Proxy(r, { get: (t, k) => (k === "continue" ? () => { served++; return sameFonts(t); } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) })));
    return page;
  };
  return own;
};
let served = 0;

/**
 * Two pictures of one and the same page can differ in a point or two. So the version from before is drawn several times, and
 * each picture of the new one has to be, byte for byte, one that the version from before gives as well.
 */
const strange = (b: Pictures, olds: Pictures[]) => { const [first] = olds; return [...new Set([...first.keys(), ...b.keys()])].filter((k) => k !== "fonts" && !olds.some((a) => a.has(k) && b.has(k) && a.get(k)!.equals(b.get(k)!))); };
let same = 0, seen = 0, compared = 0, varied = 0;
const jobs = adapted.flatMap((slug) => fixtures.map((fixture) => ({ slug, fixture })));
await Promise.all([0, 1].map(async () => {
  for (let job; (job = jobs.shift()); ) {
    const { slug, fixture } = job, name = `${slug} ${fixture}`;
    const olds = [await pictures(before, slug, fixture)], b = await pictures(after, slug, fixture);
    olds.push(await pictures(before, slug, fixture));
    const own = differing(olds[0], olds[1]);
    varied += own.length;
    for (const k of own) console.log(`   ${name}: before against itself, ${k}:`, await points(olds[0].get(k), olds[1].get(k)));
    while (strange(b, olds).length && olds.length < 6) olds.push(await pictures(before, slug, fixture));
    const left = strange(b, olds);
    compared += b.size - 1;
    if (!left.length) same++;
    console.log(left.length ? "FAIL" : "ok", name, `${b.size - 1} pictures, ${[...b.keys()].filter((k) => k.startsWith("pdf")).length} of them PDF pages; before drawn ${olds.length} times`, left);
    for (const k of left) console.log("   ", k, await points(olds[0].get(k), b.get(k)));
    if (fixture !== fixtures[0]) continue;
    const other = strange(await pictures(changed, slug, fixture), olds);
    const both = other.some((k) => k.startsWith("pdf")) && other.some((k) => k.startsWith("slide"));
    if (both) seen++;
    console.log(both ? "ok" : "FAIL", `${slug} with one colour changed: ${other.length} pictures differ`);
  }
}));
await browser.close();
console.log("failed requests", [...new Set(failed)].slice(0, 20), `fonts given to the PDFs: ${served}`);
console.log(`themes: ${same} of ${adapted.length * fixtures.length} decks the same in all of ${compared} pictures; before differed from itself in ${varied}; the changed colour seen in ${seen} of ${adapted.length}`);
process.exit(adapted.length === 8 && same === 16 && compared === 288 && seen === 8 ? 0 : 1);
