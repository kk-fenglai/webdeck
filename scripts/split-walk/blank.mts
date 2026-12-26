// Temporary: can a frame without src, srcdoc and sandbox hold the copy, and what may it do?  blank.mts <chrome|chromium|firefox|webkit>
import { createServer } from "node:http"; import { createRequire } from "node:module"; import { crc32, deflateSync } from "node:zlib";
import { frameWrapper, pageHeaders, wrapperCsp } from "../../apps/web/lib/pages/frame.ts";
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core") as typeof import("playwright-core"), name = process.argv[2];
const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([l, b, c]); };
const png = (i: number) => { const h = Buffer.alloc(13), w = 400, t = 300; h.writeUInt32BE(w); h.writeUInt32BE(t, 4); h[8] = 8; h[9] = 2; const row = Buffer.alloc(1 + w * 3, 20 * i); row[0] = 0; return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", h), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: t }, () => row)))), chunk("IEND", Buffer.alloc(0))]); };
let hits: string[] = [], lazy = "", outside = 0;
const other = createServer((_q, r) => { outside++; r.writeHead(200, { "content-type": "image/png" }).end(png(1)); }); await new Promise<void>((r) => other.listen(0, "127.0.0.1", r)); const X = `http://127.0.0.1:${(other.address() as { port: number }).port}`;
const server = createServer((q, r) => { const O = `http://127.0.0.1:${(server.address() as { port: number }).port}`, u = q.url!; hits.push(u);
  if (u === "/") r.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "secret=1", "content-security-policy": wrapperCsp(O) }).end(frameWrapper({ title: "x", lang: "en", src: `${O}/doc` }));
  else if (u === "/doc") r.writeHead(200, pageHeaders(O)).end(`<!doctype html><body>${Array.from({ length: 10 }, (_, i) => `<p>w${i}</p><img ${lazy} width="400" height="300" alt="Picture ${i}" src="${O}/img/${i}.png">`).join("<p>x</p>".repeat(8))}</body>`);
  else if (/^\/img/.test(u)) r.writeHead(200, { "content-type": "image/png", "cache-control": "private, max-age=9999" }).end(png(+/(\d+)/.exec(u)![1])); else r.writeHead(404).end(); });
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); const O = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const b = await (name === "chrome" ? pw.chromium.launch({ channel: "chrome" }) : pw[name as "chromium"].launch({ executablePath: process.env.CHROMIUM_PATH || undefined }));
for (lazy of ["", 'loading="lazy"']) { hits = []; const p = await b.newPage({ viewport: { width: 1000, height: 700 } }); await p.goto(`${O}/`); await p.waitForTimeout(800); const im = () => hits.filter((h) => /img/.test(h)).length, before = im(), f = p.frames()[1];
  const touch = await f.evaluate(`(()=>{const f=document.createElement("iframe");f.style.cssText="position:fixed;left:-20000px;top:0;width:720px;height:1048px;visibility:hidden";document.documentElement.appendChild(f);window.f_=f;try{const d=f.contentDocument;return d?"can be touched, origin "+f.contentWindow.origin+", address "+d.URL:"contentDocument is null"}catch(e){return e.name+": "+e.message}})()`);
  console.log(`N ${name}, ${lazy || "plain"}: a frame without src: ${touch}`);
  if (String(touch).startsWith("can be")) {
    await f.evaluate(`(()=>{const c=document.documentElement.cloneNode(true);c.querySelectorAll("iframe,script").forEach(x=>x.remove());const d=f_.contentDocument;d.open();d.write("<!doctype html>"+c.outerHTML);d.close()})()`); await p.waitForTimeout(1200);
    console.log(`N ${name}, ${lazy || "plain"}: ${before} requests before the copy, ${im()} with it; loaded in the copy: ${await f.evaluate(`[...f_.contentDocument.images].filter(x=>x.naturalWidth).length`)}; ${await f.evaluate(`f_.contentDocument.compatMode+" "+f_.contentDocument.URL.replace(/:\\d+/,"")`)}`);
    if (!lazy) { const t = (code: string) => f.evaluate(`(()=>{try{return "ALLOWED: "+String(f_.contentWindow.eval(${JSON.stringify(code)})).slice(0,60)}catch(e){return "refused, "+e.name}})()`);
      for (const [what, code] of [["document.cookie", "document.cookie"], ["localStorage", "localStorage.length"], ["the page around", "parent.parent.document.title"], ["top.document", "top.document.title"], ["moving the page around away", `top.location.href="${X}/"; "no error"`], ["eval", "1+1"]]) console.log(`N ${name}, inside the copy, ${what}: ${await t(code)}`);
      await f.evaluate(`(()=>{const d=f_.contentDocument,i=d.createElement("img");i.src="${X}/o.png";d.body.appendChild(i);try{f_.contentWindow.fetch("${O}/img/1.png").then(()=>{window.got_="ALLOWED"},()=>{window.got_="refused"})}catch(e){window.got_="refused"}const s=d.createElement("script");s.src="${X}/s.js";d.body.appendChild(s)})()`); await p.waitForTimeout(700);
      console.log(`N ${name}, inside the copy: requests to another site ${outside}; fetch ${await f.evaluate("window.got_")}; the page around is still ${p.url().replace(/:\d+/, "")}`); outside = 0; } }
  await p.close(); }
await b.close(); process.exit();
