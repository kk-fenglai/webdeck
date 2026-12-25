// Temporary: writes down every form post that reaches the site, before the site sees it.
const http = require("node:http"), { appendFileSync } = require("node:fs"), emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (name, req, ...rest) {
  if (name === "request" && req.method === "POST" && req.url.startsWith("/login")) { const at = Date.now(); let body = ""; const push = req.push; req.push = function (d, ...r) { if (d) body += d.toString("latin1"); else appendFileSync(process.env.GOT, JSON.stringify({ at, to: /[\w.+-]+@example\.com/.exec(body)?.[0] }) + "\n"); return push.call(this, d, ...r); }; }
  return emit.call(this, name, req, ...rest);
};
