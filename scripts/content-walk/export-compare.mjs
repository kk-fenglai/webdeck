// Pages, text, pictures and fonts of each page of the exports, and one export through the site itself.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { BASES, check, done, launch, plan, seed, signIn, W } from "./lib.mjs";
plan(17);
const req = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { getDocumentProxy, getResolvedPDFJS } = await import(pathToFileURL(req.resolve("unpdf"))), { OPS } = await getResolvedPDFJS();
async function read(name) {
  const d = await getDocumentProxy(new Uint8Array(readFileSync(`${W}/export-${name}.pdf`))), out = [];
  for (let i = 1; i <= d.numPages; i++) {
    const p = await d.getPage(i), ops = await p.getOperatorList(), fonts = new Set(); const pictures = [];
    ops.fnArray.forEach((f, k) => { if (f === OPS.paintImageXObject) pictures.push(ops.argsArray[k].slice(1, 3).join("x")); if (f === OPS.setFont) { try { fonts.add(p.commonObjs.get(ops.argsArray[k][0]).name.replace(/^[A-Z]{6}\+/, "")); } catch { fonts.add("?"); } } });
    out.push({ size: p.view.slice(2).join("x"), pictures, shapes: ops.fnArray.filter((f) => f === OPS.constructPath || f === OPS.fill).length, fonts: [...fonts].sort(), text: (await p.getTextContent()).items.map((t) => t.str).join("|") });
  }
  return out;
}
/** The icon a browser draws for a missing picture is a small picture too. */
const real = (page) => page.pictures.filter((x) => x.split("x")[0] > 100);
const fonts = (name) => [...new Set(readFileSync(`${W}/export-${name}.pdf`, "latin1").match(/\/FontName \/[\w+-]+/g))].map((x) => x.replace(/.*[/+]/, "")).sort();
const old = await read("old"), now = await read("new"), KINDS = ["outside", "uploaded", "in the slides"], same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
check("both exports have six pages", old.length === 6 && now.length === 6, [old.length, now.length]);
for (let i = 0; i < 6; i++) check(`page ${i + 1} is the same as before in size, text, pictures, shapes and fonts`, same(old[i], now[i]), same(old[i], now[i]) ? now[i] : { old: old[i], new: now[i] });
KINDS.forEach((k, i) => check(`the picture ${k} is there`, real(now[i]).length === 1, now[i].pictures));
check("the fonts in the file are the same as before", fonts("new").length > 0 && same(fonts("old"), fonts("new")), { old: fonts("old"), new: fonts("new") });
const pics = async (n) => (await read(n)).slice(0, 3).map((x) => real(x).length);
{ const p = await pics("strict"); check("a picture on the server's own machine is not fetched, the two others are", p[0] > 0 && !p[1] && p[2] > 0, p); }
{ const p = await pics("slow-old"); check("browser slow to start, code from before: the outside picture is there", p[0] > 0, p); }
{ const p = await pics("slow-first"); check("browser slow to start, first version of this change: the outside picture is lost", !p[0], p); }
{ const p = await pics("slow-new"); check("browser slow to start, now: all three pictures are there", p.every((n) => n > 0), p); }
const b = await launch();
for (const w of ["old", "new"]) { const c = await b.newContext(); await signIn(c, undefined, BASES[w]); const r = await c.request.get(`${BASES[w]}/api/decks/${seed.plain.id}/pdf`, { timeout: 60000 }); if (r.ok()) writeFileSync(`${W}/export-site-${w}.pdf`, await r.body()); else console.log(w, "export answered", r.status()); }
const so = await read("site-old"), sn = await read("site-new");
check("exported through the site: as many pages as before, and the same", so.length === 4 && same(so, sn), so.map((x, i) => same(x, sn[i])));
check("exported through the site: its outside picture is there", real(sn[3]).length === 1, sn.map((x) => x.pictures));
await done(b);
