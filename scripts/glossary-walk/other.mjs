// Plays the AI, which leaves the glossary's words as they are, and the other site that the links lead to.
import { createServer } from "node:http";
createServer((req, res) => {
  if (req.method === "GET") { const path = decodeURIComponent(req.url); res.writeHead(path === "/bottle/保温杯" ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><title>other site</title><h1>${path === "/bottle/保温杯" ? "the right page" : "no such page"}</h1>`); return; }
  let b = ""; req.setEncoding("utf8").on("data", (d) => { b += d; }).on("end", () => {
    const { segments } = JSON.parse(JSON.parse(b).messages.at(-1).content);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "1", created: 0, model: "fake", object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", refusal: null, content: JSON.stringify({ segments: segments.map(({ id, text }) => ({ id, text: `DE ${text}` })) }) } }] }));
  });
}).listen(3482, "127.0.0.1");
