// Plays the AI. Translations: French never comes, the other languages do. Cards: the first request for a file never comes, the next does.
import { createServer } from "node:http";
const seen = new Set();
createServer((req, res) => {
  let b = ""; req.setEncoding("utf8").on("data", (d) => { b += d; }).on("end", () => {
    const { messages } = JSON.parse(b), system = messages[0].content, user = messages.at(-1).content;
    const say = (o) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ id: "1", created: 0, model: "fake", object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", refusal: null, content: JSON.stringify(o) } }] })); };
    const silent = (what) => { const t = Date.now(); console.log("silent:", what); res.on("close", () => console.log(`broken off: ${what} after ${((Date.now() - t) / 1000).toFixed(1)} s`)); };
    const to = / to ([\w-]+)\./.exec(system)?.[1];
    if (to && !system.includes("product cards")) return to === "fr" ? silent("fr") : say({ segments: JSON.parse(user).segments.map(({ id, text }) => ({ id, text: `(${to}) ${text}` })) });
    const file = /File: (.+?) \(/.exec(user)[1];
    if (!seen.has(file)) { seen.add(file); return silent(file); }
    const at = { page: 1, quote: "KB-500" };
    say({ cards: [{ model: "KB-500", name: "Bottle 500 ml", category: null, description: null, specs: [{ key: "Capacity", value: "500 ml", source: at }], priceRange: null, moq: null, certs: null, leadTime: null, packing: null }], skipped: [], notes: null });
  });
}).listen(3482, "127.0.0.1");
