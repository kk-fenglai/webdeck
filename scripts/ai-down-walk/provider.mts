// Temporary: stands for the AI provider in the walk of fix/ai-down-notice. It answers, or refuses as OpenRouter documents it.
//   POST /mode with the name of a mode; everything else is a call.
import { createServer } from "node:http";

type Refusal = { status: number; metadata?: object; headers?: Record<string, string> };
const REFUSES: Record<string, Refusal> = {
  "401": { status: 401 }, "402": { status: 402, metadata: { limit_source: "openrouter_credits" } }, "403": { status: 403, metadata: { error_type: "permission_denied" } }, "404": { status: 404, metadata: { error_type: "not_found" } },
  budget: { status: 403, metadata: { limit_source: "openrouter_workspace_budget" } }, bare: { status: 403 },
  held: { status: 402, metadata: { limit_source: "openrouter_in_flight_budget", reason: "in_flight_budget_exhausted" }, headers: { "retry-after": "5" } },
  flagged: { status: 403, metadata: { reasons: ["violence"], flagged_input: "PROVIDER-WORDS" } }, busy: { status: 429 }, long: { status: 400 },
};
const SLIDES = "<lang>en</lang>\n<data>{\"values\":[],\"charts\":[]}</data>\n<slide>\n# WRITTEN\n</slide>\n<reply-lang>en</reply-lang>\n<reply>WRITTEN</reply>";
const PAGE = "<!DOCTYPE html><html lang=\"en\"><head><title>WRITTEN</title></head><body><h1>WRITTEN</h1></body></html>\n<reply-lang>en</reply-lang>\n<reply>WRITTEN</reply>";

let mode = "works";
createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; }).on("end", () => {
    if (req.url === "/mode") {
      if (body !== "works" && body !== "gone" && !(body in REFUSES)) { res.writeHead(400).end(); return; }
      mode = body;
      res.end();
      return;
    }
    if (mode === "gone") { req.socket.destroy(); return; }
    const json = { "content-type": "application/json" };
    if (mode in REFUSES) {
      const { status, metadata, headers = {} } = REFUSES[mode];
      res.writeHead(status, { ...json, ...headers, "x-should-retry": "false" }).end(JSON.stringify({ error: { code: status, message: "PROVIDER-WORDS sk-or-FAKE", metadata } }));
      return;
    }
    const call = JSON.parse(body), base = { id: "1", created: 0, model: "walk" };
    if (call.stream) {
      const content = String(call.messages[0].content).includes("<slide>") ? SLIDES : PAGE;
      res.writeHead(200, { "content-type": "text/event-stream" }).end(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      return;
    }
    const answer = call.response_format?.json_schema?.name === "translation"
      ? { segments: JSON.parse(call.messages[1].content).segments } : { mode: "rewrite", edits: [], replyLang: "", reply: "" };
    res.writeHead(200, json).end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", refusal: null, content: JSON.stringify(answer) } }] }));
  });
}).listen(4010, "127.0.0.1", () => console.log("provider ready"));
