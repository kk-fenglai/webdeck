// What a script in made content can reach, signed in, on every way the content is shown. The content only writes down what
// it found, on its own page. The same checks run on the code from before, which has to fail each of them.
import { base, check, done, kept, launch, note, plan, seed, signIn, which } from "./lib.mjs";
plan(which === "new" ? 12 : 11);
const b = await launch(), ctx = await b.newContext({ viewport: { width: 1366, height: 900 } });
await signIn(ctx);
const reachedBy = (m) => !!m && (m.origin === base || /READ/.test(m.session ?? "") || m.storage === "open");
/** The answer, or null when it does not come in time. */
const soon = (p) => Promise.race([p.catch(() => null), new Promise((r) => setTimeout(() => r(null), 1000))]);
async function look(name, url) {
  const p = await ctx.newPage(), file = name.startsWith("file ") && name.slice(5);
  const saved = file && p.waitForEvent("download", { timeout: 5000 }).then((d) => d.suggestedFilename(), () => null);
  await p.goto(base + url).catch(() => {});
  let mark = null;
  for (let i = 0; i < (file ? 12 : 60) && !mark; i++) {
    await p.waitForTimeout(100);
    // the content's own document: the page, or the frame in it. Pages that the content embeds show made content too, with marks of their own.
    const f = which === "new" && name.startsWith("public") ? p.mainFrame().childFrames()[0] : p.mainFrame();
    mark = JSON.parse((f && (await soon(f.evaluate(() => document.documentElement.dataset.mark ?? null)))) ?? "null");
  }
  const download = file ? await saved : undefined;
  // kept out: by the content's own report that it ran in an origin of its own and was refused, or by being saved instead of shown
  if (file) kept(`${name} is saved, not shown`, !mark && download === file, reachedBy(mark), { mark, download });
  else kept(`${name}: the content runs apart from the account`, mark?.origin === "null" && mark.storage === "denied" && mark.session === "blocked", reachedBy(mark), mark ?? "no content script ran");
  await p.close();
}
for (const k of ["evil", "old"]) await look(`public ${k}`, `/p/${seed[k].slug}`);
await look("public translation", `/p/${seed.evil.slug}?lang=de`);
await look("preview", `/api/decks/${seed.evil.id}/preview`);
await look("preview of a translation", `/api/decks/${seed.evil.id}/preview?lang=de`);
await look("presenting", `/api/decks/${seed.evil.id}/preview?mode=present`);
await look("cover opened directly", `/api/projects/${seed.evil.id}/cover`);
for (const f of ["page.html", "drawing.svg", "fake.pdf"]) await look(`file ${f}`, `/api/files/${seed.files[f]}`);
{
  const p = await ctx.newPage(); await p.goto(`${base}/slides/${seed.evil.id}`);
  const frame = await (await p.waitForSelector('iframe[title="preview"]')).contentFrame();
  await frame.waitForFunction(() => !!window.webdeck && document.querySelector("h1")?.textContent.includes("Marked slides")); await p.waitForTimeout(1200);
  await frame.evaluate(() => { document.getElementById("js").click(); }).catch(() => {});
  await p.waitForTimeout(300);
  const got = await frame.evaluate(() => ({ ...document.documentElement.dataset }));
  const ran = ["mark", "onerror", "js", "svg", "fake"].filter((k) => k in got);
  kept("studio preview: scripts in the content do not run", !ran.length, reachedBy(got.mark && JSON.parse(got.mark)), { ran });
  if (which === "new") {
    const before = p.url(); await frame.evaluate(() => document.getElementById("fb").click()); await p.waitForTimeout(400);
    check("studio preview: a form in the content goes nowhere", await frame.evaluate(() => !!window.webdeck) && p.url() === before);
  }
  await p.close();
}
{ const r = await ctx.request.get(`${base}/api/files/${seed.files["page.html"]}`); note("page.html headers", Object.fromEntries(["content-type", "content-disposition", "x-content-type-options"].map((h) => [h, r.headers()[h]]))); }
await done(b);
