// Temporary: plays the model, and says that every call cost ten cents.
import { createServer } from "node:http";
const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cost: 0.1 };
const SLIDES = '<lang>zh-CN</lang>\n<data>{"values":[],"charts":[]}</data>\n<slide>\n# 橱柜报价\n</slide>\n<slide>\n## 交期\n\n- 30 天\n</slide>\n<reply-lang>zh-CN</reply-lang>\n<reply>写好了两页。</reply>';
const PAGE = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>橱柜报价</title></head><body><h1>橱柜报价</h1><p>交期 30 天。</p></body></html>\n<reply-lang>zh-CN</reply-lang>\n<reply>写好了一个网页。</reply>';
createServer((req, res) => {
  let body = "";
  req.setEncoding("utf8").on("data", (d) => { body += d; }).on("end", () => {
    const base = { id: "1", created: 0, model: "test" }, asked = JSON.parse(body);
    if (!asked.stream) {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", refusal: null, content: JSON.stringify({ mode: "rewrite", edits: [], replyLang: "", reply: "" }) } }], usage }));
    }
    const content = asked.messages[0].content.includes("<slide>") ? SLIDES : PAGE;
    res.setHeader("content-type", "text/event-stream");
    res.end([{ choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: "stop" }] }, { choices: [], usage }].map((c) => `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", ...c })}\n\n`).join("") + "data: [DONE]\n\n");
  });
}).listen(3491, "127.0.0.1");
