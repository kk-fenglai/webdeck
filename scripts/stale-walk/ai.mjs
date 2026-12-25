// Plays the AI: each text comes back with DE in front.
import { createServer } from "node:http";
createServer((req, res) => {
  let b = ""; req.setEncoding("utf8").on("data", (d) => { b += d; }).on("end", () => {
    const { segments } = JSON.parse(JSON.parse(b).messages.at(-1).content);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "1", created: 0, model: "fake", object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", refusal: null, content: JSON.stringify({ segments: segments.map(({ id, text }) => ({ id, text: `DE ${text}` })) }) } }] }));
  });
}).listen(3482, "127.0.0.1");
