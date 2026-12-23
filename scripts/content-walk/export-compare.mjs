// Pages, text, pictures and fonts of each page of the exports, and one export through the site itself.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { BASES, check, done, launch, plan, seed, signIn, W } from "./lib.mjs";
plan(16);
const req = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { getDocumentProxy, getResolvedPDFJS } = await import(pathToFileURL(req.resolve("unpdf"))), { OPS } = await getResolvedPDFJS();
async function read(name) {
  const d = await getDocumentProxy(new Uint8Array(readFileSync(`${W}/export-${name}.pdf`))), out = [];
  for (let i = 1; i <= d.numPages; i++) {
    const p = await d.getPage(i), ops = await p.getOperatorList(), fonts = new Set(); let pictures = 0;
    ops.fnArray.forEach((f, k) => { if (f === OPS.paintImageXObject) pictures++; if (f === OPS.setFont) { try { fonts.add(p.commonObjs.get(ops.argsArray[k][0]).name.replace(/^[A-Z]{6}\+/, "")); } catch { fonts.add("?"); } } });
    out.push({ size: p.view.slice(2).join("x"), pictures, shapes: ops.fnArray.filter((f) => f === OPS.constructPath || f === OPS.fill).length, fonts: [...fonts].sort(), text: (await p.getTextContent()).items.map((t) => t.str).join("|") });
  }
  return out;
}
const old = await read("old"), now = await read("new"), KINDS = ["outside", "uploaded", "in the slides"], same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
check("both exports have six pages", old.length === 6 && now.length === 6, [old.length, now.length]);
for (let i = 0; i < 6; i++) check(`page ${i + 1} is the same as before in size, text, pictures, shapes and fonts`, same(old[i], now[i]), same(old[i], now[i]) ? now[i] : { old: old[i], new: now[i] });
KINDS.forEach((k, i) => check(`the picture ${k} is there`, now[i]?.pictures > 0, now[i]?.pictures));
const pics = async (n) => (await read(n)).slice(0, 3).map((x) => x.pictures);
{ const p = await pics("strict"); check("a picture on the server's own machine is not fetched, the two others are", p[0] > 0 && !p[1] && p[2] > 0, p); }
{ const p = await pics("slow-old"); check("browser slow to start, code from before: the outside picture is there", p[0] > 0, p); }
{ const p = await pics("slow-first"); check("browser slow to start, first version of this change: the outside picture is lost", !p[0], p); }
{ const p = await pics("slow-new"); check("browser slow to start, now: all three pictures are there", p.every((n) => n > 0), p); }
const b = await launch();
for (const w of ["old", "new"]) { const c = await b.newContext(); await signIn(c, undefined, BASES[w]); const r = await c.request.get(`${BASES[w]}/api/decks/${seed.plain.id}/pdf`, { timeout: 60000 }); if (r.ok()) writeFileSync(`${W}/export-site-${w}.pdf`, await r.body()); else console.log(w, "export answered", r.status()); }
const so = await read("site-old"), sn = await read("site-new");
check("exported through the site: as many pages as before, and the same", so.length === 4 && same(so, sn), so.map((x, i) => same(x, sn[i])));
check("exported through the site: its outside picture is there", sn[3].pictures > 0, sn.map((x) => x.pictures));
await done(b);
