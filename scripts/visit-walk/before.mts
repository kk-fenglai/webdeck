// Temporary: the reader's side of the release before this one, from its own source: the page with its own tracking script, and the route that script reports to.
//   before.mts <port> <checkout of that release>     (TSX_TSCONFIG_PATH is that checkout's)
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { run } from "./harness.mts";

const [port, checkout] = process.argv.slice(2);
const from = (file: string) => import(pathToFileURL(`${checkout}/apps/web/app/${file}/route.ts`).href);
const page = await from("p/[slug]"), beacon = await from("api/t");

createServer((req, res) => {
  let body = "";
  req.setEncoding("utf8").on("data", (d) => { body += d; }).on("end", async () => {
    try {
      const slug = req.url!.match(/^\/p\/([^/?]+)/)?.[1], method = req.method!, headers = new Headers(Object.entries(req.headers).map(([k, v]): [string, string] => [k, String(v)]));
      const route = slug ? page[method] : req.url === "/api/t" ? beacon[method] : null;
      if (!route) { res.writeHead(404).end(); return; }
      const { res: answer, after } = await run(route, `http://${req.headers.host}${req.url}`, slug ? { slug } : {}, { method, headers, ...(method === "POST" ? { body } : {}) });
      res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), "x-walk-release": "before" }).end(await answer.text());
      await after;
    } catch (e) { console.log(req.method, req.url, e); if (!res.headersSent) res.writeHead(500); res.end(); }
  });
}).listen(Number(port), "127.0.0.1", () => console.log("the release before, on", port));
