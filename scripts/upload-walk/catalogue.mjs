// Temporary: a supplier's web page to import, under an address that only this machine has.
//   catalogue.mjs <port>
import { createServer } from "node:http";

createServer((req, res) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
  .end("<!DOCTYPE html><html><head><title>K-Series catalogue</title></head><body><p>K-200 Steel cup</p><p>Price: USD 11.80</p><p>MOQ: 500 pcs</p></body></html>"))
  .listen(Number(process.argv[2]), () => console.log("catalogue on", process.argv[2]));
