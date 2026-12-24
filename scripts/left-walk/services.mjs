// Temporary: stands in for the mail service and for the group robots of WeCom and DingTalk. Everything the site sends ends up in one file.
//   services.mjs <mail port> <robot port> <key> <certificate> <file>
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecure } from "node:https";

const [mail, robots, key, cert, file] = process.argv.slice(2);
const answer = (line) => (req, res) => {
  let body = "";
  req.setEncoding("utf8").on("data", (d) => { body += d; }).on("end", () => {
    if (req.method === "POST") appendFileSync(file, JSON.stringify(line(req, JSON.parse(body))) + "\n");
    res.writeHead(200, { "content-type": "application/json" }).end('{"id":"1","errcode":0}');
  });
};
createServer(answer((_, { to, subject, text }) => ({ to: [to].flat().join(), subject, text }))).listen(Number(mail), "127.0.0.1", () => console.log("mail stand-in, on", mail));
createSecure({ key: readFileSync(key), cert: readFileSync(cert) }, answer((req, body) => ({ to: new URL(req.url, "https://x").searchParams.get("key"), host: req.headers.host, subject: "", text: JSON.stringify(body) })))
  .listen(Number(robots), "127.0.0.1", () => console.log("robot stand-in, on", robots));
