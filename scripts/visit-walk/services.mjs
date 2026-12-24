// Temporary: what stands in front of the site and what receives its mail, both on this machine.
//   services.mjs <port> <the site's port> <port of the release before> <mail port> <file of beacons> <file of mails>
// A link whose name ends in "-before" is answered by the release before, until POST /walk/release/<slug>: from then on the site has it, and pages opened earlier stay as they are.
import { appendFileSync } from "node:fs";
import { createServer, request } from "node:http";

const [port, site, before, mail, beacons, mails] = process.argv.slice(2);
const released = new Set();
const slugIn = (text) => { try { return JSON.parse(text).slug; } catch { return undefined; } };

createServer((req, res) => {
  const parts = [];
  req.on("data", (d) => parts.push(d)).on("end", () => {
    const body = Buffer.concat(parts), at = Date.now(), path = req.url.split("?")[0];
    const release = path.match(/^\/walk\/release\/(.+)$/)?.[1];
    if (release) { released.add(release); res.end("released"); return; }
    const isBeacon = req.method === "POST" && (path === "/api/t" || /^\/p\/[^/]+\/visit$/.test(path));
    const slug = path.match(/^\/p\/([^/]+)/)?.[1] ?? (path === "/api/t" ? slugIn(body.toString()) : undefined);
    const to = slug?.endsWith("-before") && !released.has(slug) ? before : site;
    const forward = request({ host: "127.0.0.1", port: to, method: req.method, path: req.url, headers: req.headers }, (answer) => {
      const headers = { ...answer.headers };
      if (headers.location) headers.location = headers.location.replace(/^http:\/\/(localhost|127\.0\.0\.1):\d+/, `http://localhost:${port}`);
      if (isBeacon) appendFileSync(beacons, JSON.stringify({ at, slug, path, by: to === before ? "before" : "site", status: answer.statusCode, body: body.toString() }) + "\n");
      res.writeHead(answer.statusCode, headers);
      answer.pipe(res);
    });
    forward.on("error", (e) => { console.log(req.method, path, e.message); if (!res.headersSent) res.writeHead(502); res.end(); });
    forward.end(body);
  });
}).listen(Number(port), () => console.log("in front of the site, on", port));

createServer((req, res) => {
  let text = "";
  req.setEncoding("utf8").on("data", (d) => { text += d; }).on("end", () => {
    if (req.method === "POST") { const { to, subject, text: words } = JSON.parse(text); appendFileSync(mails, JSON.stringify({ to: [to].flat()[0], subject, text: words }) + "\n"); }
    res.writeHead(200, { "content-type": "application/json" }).end('{"id":"1"}');
  });
}).listen(Number(mail), "127.0.0.1", () => console.log("mail stand-in, on", mail));
