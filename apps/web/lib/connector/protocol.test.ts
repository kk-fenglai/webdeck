import test from "node:test";
import assert from "node:assert/strict";

import "./test-env";
import { NextRequest } from "next/server";
import { answer, INSTRUCTIONS } from "./protocol";
import { POST as upload } from "../../app/api/mcp/files/route";
import { POST as mcp } from "../../app/api/mcp/route";

const caller = {
  user: { id: "u1", email: "test@gmail.com", name: null }, org: { id: "o1", settings: {} }, member: {}, tokenId: "t1",
} as unknown as Parameters<typeof answer>[1];
const scheduled: (() => Promise<void>)[] = [];
const later = (work: () => Promise<void>) => { scheduled.push(work); };

type Listed = { name: string; description: string; inputSchema: { properties: Record<string, { enum?: string[]; maxItems?: number; maxLength?: number }>; required?: string[] } };
const list = async () => ((await answer({ jsonrpc: "2.0", id: 1, method: "tools/list" }, caller, later)) as { result: { tools: Listed[] } }).result.tools;
const call = async (name: string, args: unknown) =>
  ((await answer({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }, caller, later)) as { result: { isError?: boolean; content: { text: string }[] } }).result;

test("the server lists the five page tools and generate_page", async () => {
  assert.deepEqual((await list()).map((t) => t.name), ["list_pages", "read_page", "create_page", "generate_page", "update_page", "publish_page"]);
});

test("generate_page asks for one instruction, takes text, URLs and file ids, and offers the web page or slides", async () => {
  const tool = (await list()).find((t) => t.name === "generate_page")!;
  assert.deepEqual(tool.inputSchema.required, ["instruction"]);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ["instruction", "text", "urls", "file_ids", "mode", "theme"]);
  assert.deepEqual(tool.inputSchema.properties.mode.enum, ["web", "present"]);
  assert.equal(tool.inputSchema.properties.urls.maxItems, 10);
  assert.equal(tool.inputSchema.properties.file_ids.maxItems, 10);
  assert.equal(tool.inputSchema.properties.instruction.maxLength, 4000);
  assert.equal(tool.inputSchema.properties.text.maxLength, 120_000);
});

test("the calling model is told that generation goes on after the answer, and how to poll", async () => {
  const tools = await list();
  const generate = tools.find((t) => t.name === "generate_page")!.description;
  assert.match(generate, /Returns at once/);
  assert.match(generate, /read_page with this id every 15 seconds/);
  assert.match(generate, /20 generations an hour/);
  const read = tools.find((t) => t.name === "read_page")!.description;
  for (const status of ["generating", "ready", "failed"]) assert.match(read, new RegExp(`"${status}"`));
  assert.match(INSTRUCTIONS, /curl -sS -F "file=@\/path\/to\/file" -H "Authorization: Bearer \$WEBDECK_TOKEN" \S+\/api\/mcp\/files/);
});

test("arguments that do not fit are refused before anything is created", async () => {
  const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://example.com/${i}`);
  const refused: [string, unknown, RegExp][] = [
    ["no instruction", { text: "notes" }, /instruction/],
    ["an empty instruction", { instruction: "" }, /instruction/],
    ["an instruction of only spaces", { instruction: "   " }, /Say what the page should be/],
    ["an instruction over 4000 characters", { instruction: "x".repeat(4001) }, /instruction/],
    ["text over 120,000 characters", { instruction: "make a page", text: "x".repeat(120_001) }, /text/],
    ["a mode that does not exist", { instruction: "make a page", mode: "slides" }, /mode/],
    ["eleven URLs", { instruction: "make a page", urls: urls(11) }, /urls/],
    ["six URLs and five files", { instruction: "make a page", urls: urls(6), file_ids: ["a", "b", "c", "d", "e"] }, /at most 10 files and URLs together; this call has 11/],
    ["a file path instead of a URL", { instruction: "make a page", urls: ["/home/me/report.pdf"] }, /is not an http\(s\) URL/],
    ["a URL that is not http", { instruction: "make a page", urls: ["ftp://example.com/a.pdf"] }, /is not an http\(s\) URL/],
    ["an unknown theme", { instruction: "make a page", theme: "no-such-theme" }, /Unknown theme/],
  ];
  for (const [what, args, reason] of refused) {
    const r = await call("generate_page", args);
    assert.equal(r.isError, true, what);
    assert.match(r.content[0].text, reason, what);
  }
  assert.equal(scheduled.length, 0, "no generation was started");
});

const form = () => { const body = new FormData(); body.append("file", new File(["hello"], "note.txt", { type: "text/plain" })); return body; };

test("the upload endpoint takes no file without an access token", async () => {
  for (const authorization of [undefined, "Bearer not-a-webdeck-token", "Basic dGVzdDp0ZXN0", "wd_missing_the_word_bearer"]) {
    const res = await upload(new NextRequest("http://localhost/api/mcp/files", { method: "POST", body: form(), headers: authorization ? { authorization } : {} }));
    assert.equal(res.status, 401, String(authorization));
    assert.equal(res.headers.get("www-authenticate"), "Bearer");
    assert.match((await res.json()).error, /access token is required/);
  }
});

test("the MCP endpoint still answers nothing without an access token", async () => {
  const res = await mcp(new NextRequest("http://localhost/api/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }));
  assert.equal(res.status, 401);
});
