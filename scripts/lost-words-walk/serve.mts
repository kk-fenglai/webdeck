// Temporary: the browser, and the pages of the walk on an address of their own.
import { readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
export type Engine = "chromium" | "firefox" | "webkit";

/** CHROME names another Chromium, for a machine that has one of a different version. */
export const launch = (engine: Engine) => web("playwright-core")[engine].launch(engine === "chromium" && process.env.CHROME ? { executablePath: process.env.CHROME } : {});

const STUDIO = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@font-face{font-family:Inter;src:url(/inter.woff2);font-weight:100 900}:root{--font-inter:Inter}</style><link rel="stylesheet" href="/studio.css"></head><body><div id="root"></div><script src="/studio.js"></script></body></html>';
/** Serves the built studio at /studio and `pages` at their own paths. */
export async function serve(built: string, pages: Record<string, string>) {
  const server = http.createServer((q, r) => {
    const path = new URL(q.url!, "http://x").pathname;
    const send = (type: string, body: string | Buffer) => { r.setHeader("content-type", `${type}; charset=utf-8`); r.end(body); };
    if (path === "/studio") send("text/html", STUDIO);
    else if (path === "/studio.js") send("text/javascript", readFileSync(`${built}/studio.js`));
    else if (path === "/studio.css") send("text/css", readFileSync(`${built}/studio.css`));
    // the app's Latin font, where this machine has it
    else if (path === "/inter.woff2" && process.env.INTER) send("font/woff2", readFileSync(process.env.INTER));
    else if (pages[path]) send("text/html", pages[path]);
    else if (path.startsWith("/api/")) send("application/json", '{"state":"free","versionId":null}');
    else { r.statusCode = 404; r.end(); }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { site: `http://localhost:${(server.address() as AddressInfo).port}`, stop: () => server.close() };
}
