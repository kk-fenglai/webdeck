// Temporary: the public pages of this checkout, written to a folder.  pf-make.mts <folder> [theme ...]   Run in the commit before and in this one.
import { mkdirSync, writeFileSync } from "node:fs";
import { frameWrapper, pageDocument, wrapperCsp } from "../../apps/web/lib/pages/frame.ts";
import { pagePrivacyNote } from "../../apps/web/lib/privacy-note.ts";
import { protectHtml } from "../../apps/web/lib/slides/sharing.ts";
import { newNonce, sealSlides } from "../../apps/web/lib/slides/seal.ts";
import { renderPdf } from "../../apps/web/lib/slides/pdf.ts";
import { build } from "./lib.mts";
import { data } from "./decks.mts";
import { SLIDES } from "./ink.mts";
import { publicPage } from "./pb.mts";
const [out, ...themes] = process.argv.slice(2), of = (k: string, w: string) => SLIDES.find((s) => s.kind === k && s.what === w)!.md, put = (n: string, x: string | Uint8Array) => writeFileSync(`${out}/${n}`, x);
mkdirSync(out, { recursive: true });
const MD = { all: SLIDES.map((s) => s.md).join("\n\n---\n\n"), few: [of("cover", "text"), of("cover", "bars"), of("center", "text"), of("center", "code"), of("center", "lines"), of("plain", "table"), of("split", "text")].join("\n\n---\n\n") };
for (const t of themes) for (const [k, md] of Object.entries(MD)) {
  put(`${t}-${k}.html`, publicPage(md, t));
  if (process.env.EXPORT) { const built = build(md, t, "en", data); process.chdir("apps/web"); const { pdf } = await renderPdf(sealSlides(protectHtml(built, { viewOnly: false, watermark: null }), newNonce()), async () => null); process.chdir("../.."); put(`${t}-${k}.pdf`, pdf); }
}
const part = (n: number, css: string) => `<section style="padding:48px;${css}"><h2>Part ${n}</h2><p>Words of part ${n}, long enough to be read on paper.</p><svg width="300" height="60"><rect width="180" height="24" fill="#e8b04a"/><text x="190" y="18" fill="${/;color:(#\w+)/.exec(css)![1]}">1,800</text></svg></section>`;
const OWN: Record<string, string> = { nothing: "", "html economy": "html{print-color-adjust:economy}", "star economy": "*{print-color-adjust:economy}", "body economy": "body{-webkit-print-color-adjust:economy}", "print styles": "@media print{section{background:#fff!important;color:#000!important}svg text{fill:#000}}", "economy in a layer": "@layer base{html{print-color-adjust:economy}}" };
for (const [k, css] of Object.entries(OWN)) put(`free-${k.replaceAll(" ", "-")}.html`, pageDocument(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title><style>body{margin:0;font:20px sans-serif}${css}</style></head><body>${part(1, "background:#10243e;color:#ffffff")}${part(2, "background:#ffffff;color:#111111")}${part(3, "background:linear-gradient(90deg,#1d4d3a,#5b1a2e);color:#e8f5ee")}</body></html>`, () => null, { badges: false }));
put("wrapper.html", frameWrapper({ title: "x", lang: "en", src: "http://deck/doc", answersUrl: "/a", note: pagePrivacyNote({ lang: "en", email: false, questions: false }) })); put("wrapper-csp.txt", wrapperCsp("http://deck"));
process.exit(0);
