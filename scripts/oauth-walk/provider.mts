// Temporary: plays Google and Microsoft for the walk, on :3493.
import { createServer } from "node:http";
import { agrees, answers, cancels } from "../../apps/web/lib/oauth/test-provider";
createServer(async (req, res) => {
  let sent = ""; for await (const c of req) sent += c;
  const url = new URL(req.url!, "http://x");
  if (url.pathname === "/_/back") {
    const { page, person, cancel } = JSON.parse(sent);
    return void res.end((cancel ? cancels(new URL(page)) : agrees(new URL(page), person)).href);
  }
  const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  const answer = await answers(String(req.headers["x-for"]), new URLSearchParams(sent), headers) ?? Response.json({}, { status: 404 });
  res.writeHead(answer.status, { "content-type": "application/json" }); res.end(await answer.text());
}).listen(3493, "127.0.0.1");
