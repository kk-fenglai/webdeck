// node --import tsx export.mts <name> [loader]   Real exports of six pages: an outside picture, an uploaded one, one written
// into the slides, a chart, Chinese and Arabic. Run from the root of a tree; the tree's own builder and renderPdf are used.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const R = process.cwd(), W = process.env.WALK!, name = process.argv[2], loader = process.argv[3];
const m = (p: string) => import(`${R}/${p}`);
const { renderPdf } = await m("apps/web/lib/slides/pdf.ts"), { buildDeck } = await m("packages/deck/src/markdown.ts"), { themeCss } = await m("packages/deck/src/theme-css.ts");
const v = (key: string, value: number) => ({ key, label: key, value, unit: "台", display: `${value} 台`, source: null, edited: null });
const data = { values: { a: v("a", 420), b: v("b", 465), c: v("c", 515) }, charts: { sales: { key: "sales", type: "bar", title: "Units sold", categories: ["Jul", "Aug", "Sep"], series: [{ name: "Units", valueKeys: ["a", "b", "c"] }] } } };
const uploaded = readFileSync(`${W}/uploaded.txt`, "utf8").trim(), inline = `data:image/jpeg;base64,${readFileSync(`${R}/apps/web/public/themes/signal.jpg`).toString("base64")}`;
const md = `## An outside picture\n\n![outside](https://www.gstatic.com/webp/gallery/1.jpg)\n\n---\n\n## An uploaded picture\n\n![uploaded](${uploaded})\n\n---\n\n## A picture in the slides\n\n![inline](${inline})\n\n---\n\n## A chart\n\n{{chart:sales}}\n\nSold {{v:c}} in September\n\n---\n\n## 中文页：交货周期\n\n- 首批四十五天发货\n- 每箱二十四只，含税报价\n\n---\n\n## عرض أسعار الزجاجات\n\nالتسليم خلال ٤٥ يومًا، السعر شامل الضريبة`;
const html = buildDeck(md, { for: "readers", data, meta: { title: "Export", lang: "en", theme: "vault" }, themeCss }).html;
const t = Date.now(); let pdf: Uint8Array;
if (!loader) pdf = await renderPdf(html);
else {
  const { sealSlides, newNonce } = await m("apps/web/lib/slides/seal.ts"), { pictureLoader } = await m(`apps/web/lib/slides/${loader}.ts`);
  // the uploaded picture is on this machine, which the export refuses by default; "strict" leaves it refused
  const load = pictureLoader(process.argv[4] === "strict" ? {} : { isPublic: () => true }), made = Date.now();
  pdf = await renderPdf(sealSlides(html, newNonce()), async (url: string) => { const asked = Date.now(), got = await load(url); console.log(`${name}: asked for ${new URL(url).host} ${asked - made} ms after the loader was made, ${got ? `${got.data.byteLength} bytes` : "nothing"} after ${Date.now() - asked} ms`); return got; });
}
writeFileSync(`${W}/export-${name}.pdf`, pdf); console.log(name, Date.now() - t, "ms", pdf.length, "bytes"); process.exit(0);
