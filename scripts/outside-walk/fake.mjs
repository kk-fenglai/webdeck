// Temporary: stands in for the mail service and both group robots on this machine, for the walk of fix/outside-input. Writes down all it is sent.
//   fake.mjs <port> <key.pem> <cert.pem> <file>
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:https";

const [port, key, cert, file] = process.argv.slice(2);
const KEYWORD = "WebDeck"; // written out here, so that the site's own constant is not what it is checked against

function answer(host, path, body) {
  if (host === "api.resend.com") return [200, { id: "1" }];
  if (path.includes("redirect")) return [302, {}, { location: "https://old.example.com/followed?from=" + encodeURIComponent(path) }];
  // DingTalk's documented rule for a robot that asks for a keyword
  if (host === "oapi.dingtalk.com" && !JSON.stringify(body).includes(KEYWORD)) return [200, { errcode: 310000, errmsg: "keywords not in content" }];
  return [200, { errcode: 0, errmsg: "ok" }];
}
createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  let text = "";
  req.setEncoding("utf8").on("data", (d) => { text += d; }).on("end", () => {
    const host = req.headers.host.split(":")[0];
    let body = null;
    try { body = JSON.parse(text); } catch { /* a look whether it is up */ }
    const [status, json, headers] = answer(host, req.url, body);
    if (req.method === "POST") appendFileSync(file, JSON.stringify({ host, path: req.url, status, errcode: json.errcode, body }) + "\n");
    res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(json));
  });
}).listen(Number(port), "127.0.0.1", () => console.log("fake services on", port));
