// Temporary: what arrives of a beacon sent while its page closes, as a Blob and as text. Only logs: it is there to explain a report the walk saw refused.
//   closing.mjs <times> <browser>...
import { createServer } from "node:http";
import { createRequire } from "node:module";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const [times, ...engines] = process.argv.slice(2), N = Number(times), BODY = "x".repeat(700);
const got = new Map();
const page = (id, how) => `<!doctype html><title>t</title><iframe sandbox="allow-scripts" srcdoc="<h1>Slides</h1>"></iframe><script>
addEventListener("pagehide",function(){var b="${BODY}";navigator.sendBeacon("/b/${id}",${how === "blob" ? 'new Blob([b],{type:"text/plain"})' : "b"})})</script>`;
const server = createServer((req, res) => {
  const [, kind, id, how] = req.url.split("/");
  if (kind === "p") { res.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" }).end(page(id, how)); return; }
  if (kind !== "b") { res.writeHead(404).end(); return; }
  const seen = { length: req.headers["content-length"] ?? "none", type: req.headers["content-type"] ?? "none", bytes: 0, end: false };
  got.set(id, [...(got.get(id) ?? []), seen]);
  req.on("data", (d) => { seen.bytes += d.length; }).on("end", () => { seen.end = true; res.end("ok"); }).on("error", () => {});
}).listen(3010, "127.0.0.1");

for (const engine of engines) {
  const browser = await web("playwright-core")[engine].launch();
  for (const leave of ["elsewhere", "reload"]) for (const how of ["blob", "text"]) {
    const ids = Array.from({ length: N }, (_, i) => `${engine}-${leave}-${how}-${i}`), left = [...ids];
    await Promise.all(Array.from({ length: 4 }, async () => {
      const context = await browser.newContext(), tab = await context.newPage();
      for (let id; (id = left.pop());) {
        await tab.goto(`http://127.0.0.1:3010/p/${id}/${how}`);
        if (leave === "reload") await tab.reload(); else await tab.goto("about:blank");
      }
      await new Promise((r) => setTimeout(r, 2_000));
      await context.close();
    }));
    const tally = {};
    // the reloaded page closes too, when the next one opens: only the first report of each is the reload's
    for (const id of ids) {
      const s = got.get(id)?.[0], what = !s ? "never came" : !s.end ? "broke off" : s.bytes === BODY.length ? "whole" : `${s.bytes} bytes, content-length ${s.length}, ${s.type}`;
      tally[what] = (tally[what] ?? 0) + 1;
    }
    console.log(`closing ${engine}, ${leave}, sent as ${how}: ${N} times:`, JSON.stringify(tally));
  }
  await browser.close();
}
server.close();
