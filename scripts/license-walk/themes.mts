import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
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
async function pictures(root: string, slug: string, fixture: string): Promise<Pictures> {
  const dir = mkdtempSync("/tmp/pics-"), found: Pictures = new Map();
  const md = readFileSync(join(after, `examples/fixtures/${fixture}.md`), "utf8").replace(/^---\n([^]*?)\n---\n/, (_, fm: string) => `---\n${fm.split("\n").filter((l) => !/^theme\s*:/.test(l)).join("\n")}\ntheme: ${slug}\n---\n`);
  writeFileSync(`${dir}/in.md`, md);
  if (fixture === "report-zh") cpSync(join(after, "examples/fixtures/report-zh.data.json"), `${dir}/in.data.json`);
  execFileSync(process.execPath, ["--import", "tsx", join(root, "scripts/build-deck.ts"), `${dir}/in.md`, `${dir}/out.html`], { cwd: after });
  const html = readFileSync(`${dir}/out.html`, "utf8");
  if (!html.includes(`data-theme="${slug}"`)) throw new Error(`${slug}: another theme was built`);
  for (const [view, width, height] of [["desktop", 1280, 800], ["phone", 390, 844]] as const) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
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
      found.set("fonts", Buffer.from(await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family).sort().join())));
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

let same = 0, seen = 0, compared = 0;
const jobs = adapted.flatMap((slug) => fixtures.map((fixture) => ({ slug, fixture })));
await Promise.all([0, 1].map(async () => {
  for (let job; (job = jobs.shift()); ) {
    const { slug, fixture } = job, name = `${slug} ${fixture}`;
    const [a, b] = [await pictures(before, slug, fixture), await pictures(after, slug, fixture)];
    const diff = differing(a, b);
    compared += a.size - 1;
    if (!diff.length) same++;
    console.log(diff.length ? "FAIL" : "ok", name, `${a.size - 1} pictures, ${[...a.keys()].filter((k) => k.startsWith("pdf")).length} of them PDF pages, fonts loaded: ${new Set(String(a.get("fonts")).split(",")).size}`, diff);
    if (fixture !== fixtures[0]) continue;
    const other = differing(a, await pictures(changed, slug, fixture));
    const both = other.some((k) => k.startsWith("pdf")) && other.some((k) => k.startsWith("slide"));
    if (both) seen++;
    console.log(both ? "ok" : "FAIL", `${slug} with one colour changed: ${other.length} pictures differ`);
  }
}));
await browser.close();
console.log(`themes: ${same} of ${adapted.length * fixtures.length} decks the same in all of ${compared} pictures; the changed colour seen in ${seen} of ${adapted.length}`);
process.exit(adapted.length === 8 && same === 16 && seen === 8 ? 0 : 1);
