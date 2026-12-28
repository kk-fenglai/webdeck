// Plays the file store. POST /_mode {"<space> GET": "silent" | "missing"} sets how it answers for one space; without one it does its work.
import { createServer } from "node:http";
const files = new Map(), modes = new Map(), at = new Map(), peak = new Map(), deleted = new Map();
const SEEDED = Buffer.from("Model,Price\nKB-500,1.20\n");
createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://x"), chunks = [];
  req.on("data", (d) => chunks.push(d)).on("end", () => {
    const body = Buffer.concat(chunks);
    if (pathname === "/_mode") { for (const [k, v] of Object.entries(JSON.parse(body))) modes.set(k, v); return res.end(); }
    if (pathname === "/_seen") return res.end(JSON.stringify({ peak: Object.fromEntries(peak), deleted: Object.fromEntries(deleted) }));
    res.setHeader("access-control-allow-origin", "*");
    if (req.method === "OPTIONS") return res.writeHead(204, { "access-control-allow-methods": "PUT", "access-control-allow-headers": "*" }).end();
    const space = pathname.split("/")[2], who = `${space} ${req.method}`, mode = modes.get(who), from = Date.now();
    at.set(who, (at.get(who) ?? 0) + 1); peak.set(who, Math.max(peak.get(who) ?? 0, at.get(who)));
    res.on("close", () => { at.set(who, at.get(who) - 1); if (mode === "silent") console.log(`${who}: no answer, broken off after ${((Date.now() - from) / 1000).toFixed(1)} s`); });
    if (mode === "silent") return;
    if (req.method === "PUT") { files.set(pathname, body); return res.end(); }
    if (req.method === "DELETE") return setTimeout(() => { files.delete(pathname); deleted.set(space, (deleted.get(space) ?? 0) + 1); res.writeHead(204).end(); }, 100);
    const data = files.get(pathname) ?? (pathname.includes("/seed") ? SEEDED : null);
    if (mode === "missing" || !data) return res.writeHead(404, { "content-type": "application/xml" }).end("<?xml version=\"1.0\"?><Error><Code>NoSuchKey</Code><Message>no</Message></Error>");
    res.writeHead(200, { "content-type": "text/csv", "content-length": data.length }).end(data);
  });
}).listen(3490, "127.0.0.1");
