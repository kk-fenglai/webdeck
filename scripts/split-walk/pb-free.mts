// Temporary: a free page, the draft of slides opened by itself, and the export, on paper.  pb-free.mts
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { frameWrapper, pageDocument, pageHeaders, wrapperCsp } from "../../apps/web/lib/pages/frame.ts";
import { pagePrivacyNote } from "../../apps/web/lib/privacy-note.ts";
import { protectHtml } from "../../apps/web/lib/slides/sharing.ts";
import { newNonce, sealSlides } from "../../apps/web/lib/slides/seal.ts";
import { renderPdf } from "../../apps/web/lib/slides/pdf.ts";
import { slidesCsp } from "../../apps/web/lib/slides/frame.ts";
import { build, launch } from "./lib.mts";
import { data } from "./decks.mts";
import { SLIDES } from "./ink.mts";
import { differ, EXACT, ink, open, paper, publicPage, sheets } from "./pb.mts";
const part = (n: number, css: string) => `<section style="min-height:640px;padding:48px;${css}"><h2>Part ${n}</h2><p>Words of part ${n}, long enough to be read on paper.</p></section>`;
export const freePage = (line = "") => pageDocument(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title>${line}<style>body{margin:0;font:20px sans-serif}</style></head><body>${part(1, "background:#10243e;color:#fff")}${part(2, "background:#fff;color:#111")}${part(3, "background:#f5d76e;color:#222")}${part(4, "background:#1d4d3a;color:#e8f5ee")}</body></html>`, () => null, { badges: false });
if (process.argv[1].endsWith("pb-free.mts")) {
  mkdirSync("/tmp/shots", { recursive: true });
  const b = await launch(), O = "http://deck", words = (pdf: Uint8Array, name: string) => { writeFileSync(`/tmp/shots/${name}.pdf`, pdf); return [...new Set(execFileSync("pdftotext", [`/tmp/shots/${name}.pdf`, "-"], { encoding: "utf8" }).match(/Part \d/g) ?? [])].join(", "); };
  const free = async (doc: string) => { const page = await b.newPage({ viewport: { width: 1280, height: 720 } }); await page.route("**/*", (r) => { const u = r.request().url(); return u === `${O}/doc` ? r.fulfill({ headers: pageHeaders(O), body: doc }) : u === `${O}/` ? r.fulfill({ contentType: "text/html; charset=utf-8", headers: { "content-security-policy": wrapperCsp(O) }, body: frameWrapper({ title: "x", lang: "en", src: `${O}/doc`, answersUrl: "/a", note: pagePrivacyNote({ lang: "en", email: false, questions: false }) }) }) : r.abort(); }); await page.goto(`${O}/`); await page.waitForTimeout(400); return page; };
  const print = (p: Awaited<ReturnType<typeof free>>, on: boolean) => p.pdf({ format: "A4", printBackground: on, preferCSSPageSize: true, margin: { top: "10mm", bottom: "10mm", left: "10mm", right: "10mm" } });
  const one = await free(freePage()), two = await free(freePage(EXACT)), off = await print(one, false), on = await print(one, true), line = await print(two, false), S = [off, on, line].map((x) => sheets(x, "f", 96));
  console.log(`N free page: ${S.map((s) => `${s.length} sheets, ink ${ink(s).toFixed(1)} %`).join(" | ")} (unticked, ticked, unticked with the line) | unticked and ticked: ${differ(S[0], S[1])} | with the line and ticked: ${differ(S[2], S[1])}`);
  console.log(`N free page, what is on the paper of 4 parts: ${words(off, "free-unticked")} | ${words(on, "free-ticked")} | ${words(line, "free-line")}`);
  // the page alone, as if there were nothing around it
  const alone = await b.newPage(); await alone.setContent(freePage()); console.log(`N free page without the page around it: ${words(await print(alone, true), "free-alone")}`);
  const MD = SLIDES.map((s) => s.md).join("\n\n---\n\n");
  for (const t of ["signal", "vault", "dark"]) {
    const built = build(MD, t, "en", data), take = async (html: string, on: boolean) => { const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await p.route("**/*", (r) => (r.request().url() === `${O}/` ? r.fulfill({ contentType: "text/html; charset=utf-8", headers: { "content-security-policy": slidesCsp }, body: html }) : r.abort())); await p.goto(`${O}/`); await p.waitForTimeout(300); const s = sheets(await paper(p, on), "x"); await p.close(); return s; };
    const L = built.replace("<head>", () => `<head>${EXACT}`), [o, n, l] = [await take(built, false), await take(built, true), await take(L, false)], fr = await open(b, publicPage(MD, t)), F = sheets(await paper(fr.page, false), "x"), G = sheets(await paper(fr.page, true), "x");
    console.log(`N ${t}, slides opened by themselves (the preview for members, a saved file): unticked and ticked: ${differ(o, n)} | with the line and ticked: ${differ(l, n)} | unticked, by itself and in the frame: ${differ(o, F)}`);
    for (const mode of ["present", "read"]) { const m = await open(b, publicPage(MD, t), `?mode=${mode}`); console.log(`N ${t}, printed from ?mode=${mode} and from the scrolling page, unticked: ${differ(sheets(await paper(m.page, false), "x"), F)}`); await m.page.close(); }
    process.chdir("apps/web"); const { pdf } = await renderPdf(sealSlides(protectHtml(built, { viewOnly: false, watermark: null }), newNonce()), async () => null); process.chdir("../..");
    const X = sheets(pdf, "x"); process.env.FONTS = "1"; const ff = await open(b, publicPage(MD, t)); await ff.page.waitForLoadState("networkidle"); await ff.slides.evaluate(() => document.fonts.ready.then(() => {})); await ff.page.waitForTimeout(500); const FF = [sheets(await paper(ff.page, true), "x"), sheets(await paper(ff.page, false), "x")]; await ff.page.close(); delete process.env.FONTS;
    console.log(`N ${t}, the exported PDF and the public page, both with the fonts of the web: ticked: ${differ(X, FF[0])}, by more than 40: ${differ(X, FF[0], 40)} | unticked: ${differ(X, FF[1], 40)}`);
    const li = await open(b, publicPage(MD, t, "slides")), strip = (x: Uint8Array) => Buffer.from(x).toString("latin1").replace(/\/(Creation|Mod)Date \([^)]*\)/g, ""); console.log(`N ${t}, with the line, ticked and unticked, byte by byte: ${strip(await paper(li.page, true)) === strip(await paper(li.page, false)) ? "the same" : "different"}; without: ${strip(await paper(fr.page, true)) === strip(await paper(fr.page, false)) ? "the same" : "different"}`); await li.page.close(); console.log(`N ${t}, the exported PDF and the public page: ticked: ${differ(X, G)}, by more than 40: ${differ(X, G, 40)} | unticked: ${differ(X, F, 40)}`);
    const only = protectHtml(built, { viewOnly: true, watermark: null }); console.log(`N ${t}, for people who may only view: ink ${ink(await take(only, true)).toFixed(1)} %`);
    await fr.page.close();
  }
  await b.close();
}
