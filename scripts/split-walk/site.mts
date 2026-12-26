// Temporary: a published free page as /p/<slug> gives it out, with ten pictures a server answers slowly, and what was asked of the server.
import { createServer } from "node:http"; import { crc32, deflateSync } from "node:zlib";
import * as now from "../../apps/web/lib/pages/frame.ts"; import { pagePrivacyNote } from "../../apps/web/lib/privacy-note.ts";
const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([l, b, c]); };
const png = (i: number) => { const h = Buffer.alloc(13), w = 400, t = 300 + i; h.writeUInt32BE(w); h.writeUInt32BE(t, 4); h[8] = 8; h[9] = 2; const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) { row[1 + x * 3] = 200; row[2 + x * 3] = (x + i * 20) % 256; row[3 + x * 3] = 20 * i; } return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", h), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: t }, () => row)))), chunk("IEND", Buffer.alloc(0))]); };
export const LINES = 210;
const TEXT: Record<string, (i: number) => string> = { en: (i) => `w${i}; ordered goods leave the factory in time`, "zh-CN": (i) => `w${i}; 订购的货物按时出厂` };
const doc = (lang: string) => `<!doctype html><html lang="${lang}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:24px;font:16px/1.6 sans-serif;color:#1d2a35}h1{color:#0a6a5c}img{max-width:100%}</style></head><body><h1>${lang === "en" ? "Our offer" : "我们的报价"}</h1>${Array.from({ length: 10 }, (_, i) => Array.from({ length: LINES / 10 }, (_, k) => `<p>${TEXT[lang](i * 21 + k)}</p>`).join("") + `<img ${i > 3 ? 'loading="lazy" ' : ""}width="400" height="${300 + i}" alt="About ${i};" src="/img/${i}.png">`).join("")}</body></html>`;
export const lost = (all: string, lang = "en") => Array.from({ length: LINES }, (_, i) => all.split(TEXT[lang](i).replace(/\s/g, "")).length - 1).filter((n) => n !== 1).length;
/** `print()` is called in the page around each time `site.go` goes up. */
export async function serve(port: number, V: Record<string, typeof now> = { now }) {
  const site = { go: 0, which: "now", hits: [] as string[], pages: 0, O: "", close: () => { server.closeAllConnections(); server.close(); } };
  const server = createServer((q, r) => { const O = `http://localhost:${(server.address() as { port: number }).port}`, u = new URL(q.url!, O), v = V[site.which], lang = u.pathname.endsWith("zh") ? "zh-CN" : "en";
    if (u.pathname.startsWith("/p/")) ++site.pages && r.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": v.wrapperCsp(O), "cache-control": "no-store" }).end(v.frameWrapper({ title: "Offer", lang, src: `${O}/doc/${lang === "en" ? "en" : "zh"}`, answersUrl: "/a", note: pagePrivacyNote({ lang, email: false }), head: `<script>(function(){var at=null;setInterval(function(){fetch("/go").then(function(r){return r.text()}).then(function(t){if(at!==null&&t!==at&&document.visibilityState==="visible")print();at=t})},400)})()</script>` }));
    else if (u.pathname.startsWith("/doc")) r.writeHead(200, v.pageHeaders(O)).end(v.pageDocument(doc(lang), () => null, { badges: false }));
    else if (u.pathname === "/go") r.writeHead(200, { "cache-control": "no-store" }).end(String(site.go));
    else if (u.pathname.startsWith("/img")) { site.hits.push(u.pathname); setTimeout(() => r.writeHead(200, { "content-type": "image/png", "cache-control": "private, max-age=9999" }).end(png(+/(\d+)/.exec(u.pathname)![1])), 1500); }
    else r.writeHead(404).end(); });
  await new Promise<void>((r) => server.listen(port, r)); site.O = `http://localhost:${(server.address() as { port: number }).port}`; return site;
}
/** What is wrong with a phone's paper. */
export const SAYS = { en: "To print this page, open this address on a computer.", "zh-CN": "请用电脑打开这个网址，再打印。" };
const bare = (s: string) => s.normalize("NFKC").replace(/\s/g, "");
export const onlySentence = (texts: string[], lang: "en" | "zh-CN", address: string) => texts.length === 1 && bare(texts[0]) === bare(SAYS[lang] + address);
