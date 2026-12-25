// Temporary: stands in for the mail service. What the site sends ends up in one file. It takes no mail to an address with "refused" in it.
//   services.mjs <port> <file>
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const [port, file] = process.argv.slice(2);
createServer((req, res) => {
  let body = "";
  req.setEncoding("utf8").on("data", (d) => { body += d; }).on("end", () => {
    if (req.method !== "POST") return res.writeHead(200).end("ready");
    const { to, subject, text } = JSON.parse(body);
    appendFileSync(file, JSON.stringify({ to: [to].flat().join(), subject, text }) + "\n");
    if (String(to).includes("refused")) return res.writeHead(422, { "content-type": "application/json" }).end('{"statusCode":422,"name":"validation_error","message":"no such mailbox"}');
    res.writeHead(200, { "content-type": "application/json" }).end('{"id":"1"}');
  });
}).listen(Number(port), "127.0.0.1", () => console.log("mail stand-in on", port));
