// Plays the AI. German: one text loses its number. French: every text with a number loses it. Spanish: all right.
import { createServer } from "node:http";
createServer((req, res) => {
  let b = ""; req.setEncoding("utf8").on("data", (d) => { b += d; }).on("end", () => {
    const { messages } = JSON.parse(b);
    const to = / to ([\w-]+)\./.exec(messages[0].content)[1];
    const { segments } = JSON.parse(messages.at(-1).content);
    let hit = 0;
    const out = segments.map(({ id, text }) => ({ id, text: `(${to}) ${/⟦\d+⟧/.test(text) && (to === "fr" || (to === "de" && /MOQ|起订量/.test(text) && !hit++)) ? text.replace(/⟦\d+⟧/, "") : text}` }));
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "1", created: 0, model: "fake", object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", refusal: null, content: JSON.stringify({ segments: out }) } }] }));
  });
}).listen(3482, "127.0.0.1");
