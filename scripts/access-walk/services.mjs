// Temporary: stands in for the mail service, and is the other site a visitor may come from. What the site sends ends up in one file.
//   services.mjs <port> <file>
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const [port, file] = process.argv.slice(2);
const attr = (s) => s.replace(/[&"<]/g, (c) => `&#${c.charCodeAt(0)};`);
createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, "http://x");
  if (req.method === "GET") {
    const token = searchParams.get("token");
    return res.writeHead(200, { "content-type": "text/html" }).end(pathname !== "/elsewhere" ? "ready" : `<!DOCTYPE html><title>Elsewhere</title><form method="post" action="${attr(searchParams.get("to"))}">${token === null ? "" : `<input type="hidden" name="token" value="${attr(token)}">`}<button>Go</button></form>`);
  }
  let body = "";
  req.setEncoding("utf8").on("data", (d) => { body += d; }).on("end", () => {
    const { to, subject, text, html } = JSON.parse(body);
    appendFileSync(file, JSON.stringify({ to: [to].flat().join(), subject, text, html }) + "\n");
    res.writeHead(200, { "content-type": "application/json" }).end('{"id":"1"}');
  });
}).listen(Number(port), "127.0.0.1", () => console.log("mail stand-in and other site, on", port));
